// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { joinRules, firstSentence, sanitizeTheorySource } = require("../../utils/card-text");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const pf = require("../../utils/perfectionismFlow");
const pieCanvas = require("../../utils/perfectionismPieCanvas");
const ws = require("../../utils/perfectionismWorkshops");
const { fetchWorkshopVideoUrl, requestWritingFeedback, createGentleSpeaker } = require("../../utils/companionGuides");

const api = createSafeHomeApi();
const LATEST_REC_KEY = "safehome:latestTrainingRecommendation";
const INTERNAL_TOKEN_RE = /(^|_)(SCS|RSCA|HPLP|PRFQ|RFQ|PSSS|student|self|scs|rsca|hplp|prfq|rfq|psss)(_|$)|^[a-z]+_[a-z0-9_]+$/;
const TYPE_LABELS = { emotion_awareness: "情绪觉察", behavior_substitution: "行为替代", cognitive_flexibility: "想法调整", nonjudgmental_response: "非评判回应" };

function vibrateLight() {
  try { if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" }); } catch (e) {}
}
function safeDecode(raw) {
  if (!raw) return "";
  try { return decodeURIComponent(String(raw)); } catch (e) { return String(raw); }
}
function toastNone(title) {
  if (typeof wx !== "undefined" && typeof wx.showToast === "function") wx.showToast({ title, icon: "none" });
}
function navigateSafe(url) {
  if (!url || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({ url, fail: () => toastNone("页面暂时未能打开，请稍后再试") });
}
function getDpr() {
  try {
    const info = (typeof wx !== "undefined" && typeof wx.getWindowInfo === "function" && wx.getWindowInfo())
      || (typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function" && wx.getSystemInfoSync());
    if (info && Number(info.pixelRatio) > 0) return Number(info.pixelRatio);
  } catch (e) {}
  return 2;
}
function isUserFacingTag(tag) {
  return Boolean(tag && typeof tag === "string" && !INTERNAL_TOKEN_RE.test(tag) && /[\u4e00-\u9fa5]/.test(tag));
}
function formatRecSource(tags, cardIds, topic) {
  if (topic) return `${topic}练习：按自己的节奏挑一张，不必全部做完。`;
  if (cardIds && cardIds.length) return "来自本次测评结果，先推荐一张最容易完成的小练习。";
  const vis = (tags || []).filter(isUserFacingTag).slice(0, 3);
  return vis.length ? `来自这次记录中的${vis.join("、")}线索。` : "来自这次记录或测评结果中的可练习线索。";
}
function formatDose(freq, min) {
  const parts = [];
  if (min) parts.push(`每次约 ${min} 分钟`);
  if (freq) parts.push(String(freq).replace(/([一-龥])(\d)/g, "$1 $2").replace(/(\d)([一-龥])/g, "$1 $2"));
  return parts.length ? parts.join("，") : "按个人节奏练习";
}
function splitCards(cards) {
  return { cards, primaryCard: cards[0] || null, alternativeCards: cards.slice(1) };
}
function storedAssessmentReason(cardIds) {
  let stored = null;
  try { stored = wx.getStorageSync(LATEST_REC_KEY); } catch (e) {}
  if (!stored || !stored.reason || !Array.isArray(stored.cardIds) || !cardIds.some((id) => stored.cardIds.includes(id))) return "";
  const lead = String(stored.reason).split("。")[0].trim();
  return lead ? `测一测结果：${lead}。` : "";
}
function cloneSlices(list) { return (list || []).map((item) => ({ ...item })); }
function buildSelectedMap(list) { const m = {}; (list || []).forEach((item) => { m[item] = true; }); return m; }
function loadRecentEvidenceLogs(limit = 3) { return pf.filterExperimentLogs(pf.loadPracticeLogs(), limit).map(ws.formatExperimentEvidenceRow); }
function hydrateWeights(map, prefix) {
  if (!map || typeof map !== "object") return null;
  const keys = Object.keys(map).filter((k) => Number(map[k]) > 0);
  if (keys.length < 2) return null;
  return pf.normalizePieSlices(keys.map((label, i) => ({
    id: `${prefix}-${i}`, label, weight: Number(map[label]) || 10, pct: Number(map[label]) || 10, color: pf.PIE_SLICE_COLORS[i % pf.PIE_SLICE_COLORS.length],
  })));
}

const initNowBal = pf.describePieBalance(pf.PIE_INITIAL_NOW, "mother");
const initStage = pf.getChildStageProfile("all");
const initRulePresets = ws.getRuleWorkshopPresets(initStage.id);
const initRuleRigid = initRulePresets.rigidRules[0];
const initRuleException = initRulePresets.exceptionClauses[0];

Page({
  data: {
    uiThemeClass: getUiThemeClass(), loading: true, errorMessage: "", errorDetail: "", diaryId: "",
    tags: [], tagsText: "", librarySource: false, cardIds: [], cards: [], primaryCard: null, alternativeCards: [],
    expandedCardId: "", feedbackEvaluationSaving: false,

    perfectionismGuidedMode: false, cohortLabel: "家长自我苛责专题", cloudSyncNote: "",
    pendingReviewBlocked: false,
    childStageOptions: pf.CHILD_STAGE_OPTIONS, activeChildStage: initStage.id, activeStageProfile: initStage, stageDrawerOpen: false,
    userEditedRefereeThought: false, userEditedRefereeReply: false, userEditedFriendComfort: false,
    activeWorkshop: "referee", workshopRelatedCards: [], guideStripExpanded: false,
    currentGuide: pf.WORKSHOP_GUIDES.referee, currentGuideVideoUrl: "", guidedTitle: "内在裁判调音台", guidedDuration: 3,

    refereeThought: initStage.refereeThought, editingThought: false, thoughtExternalized: false, refereeSpeaking: false, refereeSubtitle: "",
    refereeInitialVolume: 10, refereeVolume: 10, refereeDialDeg: ws.refereeVolumeToDeg(10),
    refereeDialTicks: ws.REFEREE_DIAL_TICKS, refereeDialPresets: ws.REFEREE_DIAL_PRESETS,
    refereeKindReply: ws.buildRefereeReply(10), experimentOptions: initStage.microExperiments,
    selectedExperimentId: initStage.microExperiments[0].id, refereeNote: "", recentRefereeRewrites: [], refereeHistoryOpen: false,

    pieMode: "now", nowSlices: cloneSlices(initNowBal.normalized), easeSlices: cloneSlices(initNowBal.normalized),
    easePreviewSlices: cloneSlices(initNowBal.normalized), easeEdited: false, pieDeltaRows: [], exportingPiePoster: false,
    pieEditorOpen: false, pieEditorTab: "split", activeSlices: initNowBal.normalized, pulledSliceId: "mother",
    pulledSliceSummary: initNowBal.pulledSummary, pieNowSummary: initNowBal.compactSummary, pieEaseSummary: "切换后将从当前分配开始微调",
    piePresetRoles: pf.PIE_PRESET_ROLES, customRoleInput: "", mergeMode: false, mergeSelectedIds: [], mergeSelectedMap: {},
    mergeCustomLabel: "", pieNote: "", pieSnapshots: [],

    safeExperimentOptions: initStage.safeExperiments, selectedSafeExpId: initStage.safeExperiments[0].id, customSafeExpLabel: "",
    recentExperimentLogs: [], editingExperimentLogId: "",
    expectedSeverity: 7, expectedDistress: 7, actualSeverity: 0, actualDistress: 0, afterRecorded: false,
    worryScore: 7, afterWorryScore: 0, afterWorrySet: false, worryText: initStage.safeExperiments[0].worry, actualText: "",

    upTemp: 6, groundingActive: false, groundingRunning: false, groundingLeft: 60, groundingCompletedNotice: false,
    groundingSteps: pf.GROUNDING_STEPS, bodyTensionOptions: pf.BODY_TENSION_OPTIONS,
    selectedBodyParts: ["胸口发紧"], selectedBodyMap: buildSelectedMap(["胸口发紧"]),
    breathRunning: false, breathLeft: 30, breathPhaseKind: "", breathPhaseText: "准备开始",
    friendComfortText: "你今天已经撑了一整天了，刚才急了一下，不代表你不是好家长。",
    flippedToSelf: false, flipTransitioning: false, selfNoticeText: "",
    selfCommonText: "很多正在带娃的家长，累到傍晚也会绷不住。", selfKindText: "",

    ruleSubMode: "guide", rulePresets: initRulePresets,
    ruleRigidText: initRuleRigid, ruleDetectedWords: ws.detectRigidWords(initRuleRigid),
    ruleExceptionText: initRuleException,
    rulePreviewText: ws.buildFlexibleGuidePreview({ rigidRule: initRuleRigid, exceptionClause: initRuleException }),
    userEditedRuleText: false, userEditedRuleException: false,
    errorFactText: "", errorLoadOptions: ws.ERROR_LOAD_OPTIONS,
    errorSelectedLoads: [], errorSelectedLoadsMap: {}, errorLoadsText: "",
    errorConvictionText: "", errorConvictionStripped: false, errorNextStepText: "",
    recentRuleRewrites: [], ruleHistoryOpen: false,

    bedtimeWorryPresets: ws.BEDTIME_WORRY_PRESETS, bedtimeSteadyPresets: ws.BEDTIME_STEADY_PRESETS,
    bedtimeWorryText: "", bedtimeSteadyText: "", bedtimeDrawerPut: false,
    userEditedBedtimeWorry: false, userEditedBedtimeSteady: false,
    bedtimeSlip: ws.buildBedtimeClosureSlip(), recentBedtimeClosures: [], bedtimeHistoryOpen: false,

    submittingFeedback: false, instantFeedbackMode: "", crisisGuidance: { title: "", message: "", steps: [] },
    qualityCheck: {}, instantFeedback: {}, feedbackBoundaryNote: "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。",
  },

  breathTimer: null, groundingTimer: null, flipTimer: null, refereeSpeaker: null,
  pieGeoms: [], pieDrag: null, pieCanvasRect: null, pieCanvasNode: null, pieCanvasCtx: null,
  pieCanvasSize: { width: pieCanvas.PIE_CANVAS_SIZE, height: pieCanvas.PIE_CANVAS_SIZE }, cloudSyncTimer: null,

  onLoad(options = {}) {
    this._disposed = false;
    const rawCardIds = safeDecode(options.card_ids || "").split(",").filter(Boolean);
    const editLogId = safeDecode(options.editLogId || "").trim();
    const wantsPerfectionism = options.mode === "perfectionism" || Boolean(editLogId) || rawCardIds.some((id) => pf.isPerfectionismCard(id));
    if (!wantsPerfectionism && typeof wx !== "undefined" && typeof wx.redirectTo === "function") {
      const q = Object.keys(options || {}).filter((k) => options[k] !== undefined && options[k] !== null && options[k] !== "")
        .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(safeDecode(options[k]))}`).join("&");
      wx.redirectTo({ url: `/pages/task-detail/index${q ? `?${q}` : ""}` });
      return;
    }

    this.refereeSpeaker = createGentleSpeaker();
    const topicRelease = pf.getPerfectionismTopicReleaseState();
    const tags = safeDecode(options.tags || "").split(",").filter(Boolean);
    const pendingBlocked = wantsPerfectionism && !topicRelease.allowed;
    const isGuided = wantsPerfectionism && topicRelease.allowed;
    const cardIds = rawCardIds;
    const librarySource = options.source === "library" && cardIds.length > 0;
    const topic = librarySource ? safeDecode(options.topic || "") || "全部练习" : "";
    const reasonText = !librarySource && cardIds.length ? storedAssessmentReason(cardIds) : "";
    const rawW = String(options.workshop || "").trim().toLowerCase();
    const mappedW = ws.normalizeWorkshopKey(rawW);
    const workshop = editLogId ? "experiment" : (["referee", "pie", "experiment", "up", "rule", "bedtime"].includes(mappedW) ? mappedW : "referee");
    const ruleSubMode = rawW === "error_layers" ? "error" : "guide";
    const stageProfile = pf.getChildStageProfile(options.stage ? pf.saveChildStage(options.stage).id : pf.loadChildStage());
    const stageRulePresets = ws.getRuleWorkshopPresets(stageProfile.id);
    const initRigid = stageRulePresets.rigidRules[0];
    const initExc = stageRulePresets.exceptionClauses[0];
    const savedThought = pf.loadLatestThought();

    this._session = captureAuthSession();
    this.setData({
      uiThemeClass: getUiThemeClass(), tags, librarySource, cardIds, diaryId: safeDecode(options.diary_id || ""),
      tagsText: reasonText || formatRecSource(tags, cardIds, topic),
      perfectionismGuidedMode: isGuided, cohortLabel: safeDecode(options.cohortLabel || options.cohort || "").trim() || "家长自我苛责专题",
      pendingReviewBlocked: pendingBlocked,
      activeChildStage: stageProfile.id, activeStageProfile: stageProfile,
      experimentOptions: stageProfile.microExperiments, selectedExperimentId: stageProfile.microExperiments[0].id,
      safeExperimentOptions: stageProfile.safeExperiments, selectedSafeExpId: stageProfile.safeExperiments[0].id,
      worryText: stageProfile.safeExperiments[0].worry, friendComfortText: stageProfile.friendComfort,
      activeWorkshop: workshop, ruleSubMode, workshopRelatedCards: isGuided ? ws.getWorkshopRelatedCards(workshop) : [],
      currentGuide: pf.WORKSHOP_GUIDES[workshop] || pf.WORKSHOP_GUIDES.referee, guidedTitle: "内在裁判调音台",
      refereeThought: savedThought === "你又没忍住吼他，你根本不是个合格的妈妈。" ? stageProfile.refereeThought : savedThought,
      recentRefereeRewrites: ws.formatRecentRefereeRewrites(pf.loadRefereeRewrites(), 3),
      rulePresets: stageRulePresets, ruleRigidText: initRigid, ruleDetectedWords: ws.detectRigidWords(initRigid),
      ruleExceptionText: initExc, rulePreviewText: ws.buildFlexibleGuidePreview({ rigidRule: initRigid, exceptionClause: initExc }),
      recentRuleRewrites: ws.formatRecentRuleRewrites(pf.loadRuleRewrites(), 3),
      recentBedtimeClosures: ws.formatRecentBedtimeClosures(pf.loadBedtimeClosures(), 3),
      pieSnapshots: pf.loadPieSnapshots(), recentExperimentLogs: loadRecentEvidenceLogs(3),
    }, () => {
      if (this._disposed || !isGuided) return;
      if (editLogId) this.loadExperimentLogById(editLogId, { scroll: true });
      this.loadWorkshopGuideVideo(workshop);
      if (workshop === "pie") this.refreshPieView();
      this.syncPerfectionismFromCloud();
    });
    this.loadCards(tags, cardIds);
  },

  onShow() {
    const switched = Boolean(this._session && !isCurrentAuthSession(this._session));
    if (switched) {
      this._session = captureAuthSession();
      if (this.cloudSyncTimer) { clearTimeout(this.cloudSyncTimer); this.cloudSyncTimer = null; }
      this._feedbackReqId = (this._feedbackReqId || 0) + 1;
      this.setData({ instantFeedbackMode: "", submittingFeedback: false, cloudSyncNote: "" });
    }
    this.setData({
      uiThemeClass: getUiThemeClass(),
      recentExperimentLogs: loadRecentEvidenceLogs(3),
      recentRefereeRewrites: ws.formatRecentRefereeRewrites(pf.loadRefereeRewrites(), 3),
      recentRuleRewrites: ws.formatRecentRuleRewrites(pf.loadRuleRewrites(), 3),
      recentBedtimeClosures: ws.formatRecentBedtimeClosures(pf.loadBedtimeClosures(), 3),
      pieSnapshots: pf.loadPieSnapshots(),
    });
    if (this.pieCanvasRect) this.refreshPieCanvasRect();
    if (switched) this.loadCards(this.data.tags || [], this.data.cardIds || []);
    if (this.data.perfectionismGuidedMode && isLoggedIn()) this.syncPerfectionismFromCloud();
  },
  flushPerfectionismSyncNow() {
    if (!this.cloudSyncTimer) return;
    clearTimeout(this.cloudSyncTimer);
    this.cloudSyncTimer = null;
    if (!this.data.perfectionismGuidedMode) return;
    const payload = this.buildCurrentCloudPayload();
    pf.pushPerfectionismCloudState(isLoggedIn() ? api : null, payload).catch(() => null);
  },
  onHide() { this.flushPerfectionismSyncNow(); this.cleanupTimersAndAudio(); },
  onPageScroll(event) {
    const top = Number(event.scrollTop) || 0;
    if (this.pieCanvasRect) this.pieCanvasRect.top -= top - (this._pieScrollTop || 0);
    this._pieScrollTop = top;
    if (!this.pieCanvasRect || this._pieRectTimer) return;
    this._pieRectTimer = setTimeout(() => { this._pieRectTimer = null; this.refreshPieCanvasRect(); }, 100);
  },
  refreshPieCanvasRect() {
    if (typeof wx.createSelectorQuery !== "function") return;
    const scrollTop = this._pieScrollTop || 0;
    wx.createSelectorQuery().in(this).select("#valuePieCanvas").boundingClientRect().exec((res) => {
      const r = res && res[0];
      if (!r || this._disposed) return;
      this.pieCanvasRect = { left: r.left, top: r.top - ((this._pieScrollTop || 0) - scrollTop), width: r.width, height: r.height };
    });
  },
  onUnload() {
    this._disposed = true;
    this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    this.flushPerfectionismSyncNow();
    this.cleanupTimersAndAudio();
  },
  cleanupTimersAndAudio() {
    if (this._pieRectTimer) { clearTimeout(this._pieRectTimer); this._pieRectTimer = null; }
    this.stopBreathTimer();
    this.stopGroundingTimer();
    if (this.cloudSyncTimer) { clearTimeout(this.cloudSyncTimer); this.cloudSyncTimer = null; }
    if (this.flipTimer) { clearTimeout(this.flipTimer); this.flipTimer = null; }
    if (this.refereeSpeaker) {
      if (this._disposed) { this.refereeSpeaker.stop(); return; }
      this.refereeSpeaker.stop((s) => { if (!this._disposed) this.setData({ refereeSpeaking: s.speaking, refereeSubtitle: s.subtitle }); });
    }
  },

  buildCurrentCloudPayload() {
    const d = this.data;
    const logs = pf.loadPracticeLogs().slice(0, 10);
    const coolDownNotes = pf.loadCoolDownNotes();
    const worry = d.worryScore !== d.expectedSeverity ? d.worryScore : d.expectedSeverity;
    const afterSet = Boolean(d.afterWorrySet) !== Boolean(d.afterRecorded) ? Boolean(d.afterWorrySet) : Boolean(d.afterRecorded);
    const afterScore = d.afterWorryScore !== d.actualSeverity ? d.afterWorryScore : d.actualSeverity;
    return pf.buildCloudStatePayload({
      slices: d.nowSlices, desiredSlices: d.easeSlices, easeEdited: d.easeEdited,
      pieSnapshots: pf.loadPieSnapshots(), refereeRewrites: pf.loadRefereeRewrites(), coolDownNotes,
      ruleRewrites: pf.loadRuleRewrites(), bedtimeClosures: pf.loadBedtimeClosures(),
      refereeVolume: d.refereeVolume, worryScore: worry, expectedSeverity: worry, expectedDistress: d.expectedDistress,
      afterWorrySet: afterSet, afterRecorded: afterSet, afterWorryScore: afterScore, actualSeverity: afterScore, actualDistress: d.actualDistress,
      coolingTemp: d.activeWorkshop === "up" || coolDownNotes.length ? d.upTemp : undefined,
      imperfectionList: logs.map((i) => ({ ...(i.kind === "experiment" ? i : {}), title: i.title || "", body: i.body || "", date: i.dateLabel || "" })),
      repairRecords: pf.loadRepairRecords(),
    });
  },

  async syncPerfectionismFromCloud() {
    if (!isLoggedIn() || this._cloudPulling || this._disposed) return;
    const session = captureAuthSession();
    this._cloudPulling = true;
    try {
      const res = await pf.pullPerfectionismCloudState(api);
      if (this._disposed || !isCurrentAuthSession(session) || !res || !res.state) return;
      const r = res.state;
      const patch = { cloudSyncNote: res.synced ? "已与云端同步" : "暂存本机，联网后自动同步" };
      const nowS = hydrateWeights(r.value_weights, "cloud");
      if (nowS) {
        patch.nowSlices = nowS;
        if (!this.data.easeEdited) { patch.easeSlices = cloneSlices(nowS); patch.easePreviewSlices = cloneSlices(nowS); }
      }
      const easeS = hydrateWeights(r.desired_value_weights, "cloud-ease");
      if (easeS) { patch.easeSlices = easeS; patch.easePreviewSlices = easeS; patch.easeEdited = true; }
      if (Array.isArray(r.pie_snapshots) && r.pie_snapshots.length) patch.pieSnapshots = pf.replacePieSnapshots([...pf.loadPieSnapshots(), ...r.pie_snapshots]);
      if (Array.isArray(r.referee_rewrites) && r.referee_rewrites.length) {
        const rewrites = pf.replaceRefereeRewrites([...pf.loadRefereeRewrites(), ...r.referee_rewrites]);
        patch.recentRefereeRewrites = ws.formatRecentRefereeRewrites(rewrites, 3);
        if (!this.data.userEditedRefereeThought && rewrites[0] && rewrites[0].quote) patch.refereeThought = rewrites[0].quote;
      }
      if (Array.isArray(r.cool_down_notes) && r.cool_down_notes.length) {
        const notes = pf.replaceCoolDownNotes([...pf.loadCoolDownNotes(), ...r.cool_down_notes]);
        if (notes[0] && !this.data.selfKindText && notes[0].self_kind) patch.selfKindText = notes[0].self_kind;
      }
      if (Array.isArray(r.rule_rewrites) && r.rule_rewrites.length) {
        const rules = pf.replaceRuleRewrites([...pf.loadRuleRewrites(), ...r.rule_rewrites]);
        patch.recentRuleRewrites = ws.formatRecentRuleRewrites(rules, 3);
      }
      if (Array.isArray(r.bedtime_closures) && r.bedtime_closures.length) {
        const closures = pf.replaceBedtimeClosures([...pf.loadBedtimeClosures(), ...r.bedtime_closures]);
        patch.recentBedtimeClosures = ws.formatRecentBedtimeClosures(closures, 3);
      }
      if (Array.isArray(r.repair_records) && r.repair_records.length) pf.replaceRepairRecords([...pf.loadRepairRecords(), ...r.repair_records]);
      if (r.judge_scales && typeof r.judge_scales.volume === "number") {
        const vol = Math.max(0, Math.min(10, Math.round(r.judge_scales.volume)));
        patch.refereeVolume = vol;
        patch.refereeDialDeg = ws.refereeVolumeToDeg(vol);
        patch.refereeKindReply = ws.resolveRefereeReplyAfterVolumeChange({ volume: vol, currentReply: this.data.refereeKindReply, userEdited: this.data.userEditedRefereeReply });
      }
      this.setData(patch, () => { if (!this._disposed && this.data.activeWorkshop === "pie") this.refreshPieView(); });
    } catch (e) {
      if (!this._disposed && isCurrentAuthSession(session)) this.setData({ cloudSyncNote: "暂存本机，稍后自动同步" });
    } finally { this._cloudPulling = false; }
  },

  schedulePerfectionismSync() {
    if (!this.data.perfectionismGuidedMode || this._disposed) return;
    if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
    this.cloudSyncTimer = setTimeout(async () => {
      this.cloudSyncTimer = null;
      if (this._disposed) return;
      const session = captureAuthSession();
      const payload = this.buildCurrentCloudPayload();
      try {
        if (!isLoggedIn()) {
          await pf.pushPerfectionismCloudState(null, payload);
          if (!this._disposed && isCurrentAuthSession(session)) this.setData({ cloudSyncNote: "已暂存本机，登录后自动同步云端" });
          return;
        }
        const res = await pf.pushPerfectionismCloudState(api, payload);
        if (!this._disposed && isCurrentAuthSession(session)) {
          this.setData({ cloudSyncNote: res && res.synced ? (res.merged ? "已自动合并并同步至云端" : "已同步至云端") : "暂存本机，联网后自动同步" });
        }
      } catch (e) {
        if (!this._disposed && isCurrentAuthSession(session)) this.setData({ cloudSyncNote: "暂存本机，联网后自动同步" });
      }
    }, 900);
  },

  async loadWorkshopGuideVideo(workshop) {
    if (this._disposed) return;
    const url = await fetchWorkshopVideoUrl(api, workshop).catch(() => "");
    if (!this._disposed && this.data.activeWorkshop === workshop) this.setData({ currentGuideVideoUrl: url });
  },

  async loadCards(tags, cardIds = []) {
    const loadId = this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    if (this._disposed) return;
    const pendingGate = pf.canShowPendingClinicalContent();
    const topicRelease = pf.getPerfectionismTopicReleaseState();
    this.setData({ loading: true, errorMessage: "", errorDetail: "" });
    try {
      const result = cardIds.length ? await api.listCards() : await api.recommendCards({ tags, limit: 3 });
      if (this._disposed || loadId !== this._cardsLoadId) return;
      const rawAll = result.items || [];
      const hadBlocked = !pendingGate.allowed && (cardIds.length
        ? rawAll.some((c) => cardIds.includes(c.id) && pf.isPendingClinicalCard(c))
        : rawAll.some((c) => pf.isPendingClinicalCard(c)));
      const allCards = pendingGate.allowed ? rawAll : rawAll.filter((c) => !pf.isPendingClinicalCard(c));
      const byId = {};
      allCards.forEach((c) => { byId[c.id] = c; });
      const selected = cardIds.length ? cardIds.map((id) => byId[id]).filter(Boolean) : allCards.slice(0, 3);
      const list = selected.length ? selected : (pendingGate.allowed ? [] : allCards.slice(0, 3));
      const recSrc = this.data.librarySource ? "library" : (cardIds.length ? "assessment_rule" : "tag_match");
      const cards = list.map((c, idx) => this.formatCard(c, idx, recSrc));
      const first = cards[0] || null;
      const isPerfectionismFirst = Boolean(first && pf.isPerfectionismCard(first));
      const shouldGuide = topicRelease.allowed && (this.data.perfectionismGuidedMode || isPerfectionismFirst);
      const blocked = !pendingGate.allowed && (this.data.pendingReviewBlocked || (hadBlocked && !selected.length));
      this.setData({
        ...splitCards(cards), expandedCardId: first ? first.id : "", perfectionismGuidedMode: Boolean(shouldGuide),
        workshopRelatedCards: shouldGuide ? ws.getWorkshopRelatedCards(this.data.activeWorkshop) : [],
        pendingReviewBlocked: blocked,
        guidedTitle: shouldGuide ? "内在裁判调音台" : ((first && (first.user_facing_title || first.title)) || this.data.guidedTitle),
        guidedDuration: (isPerfectionismFirst && first.duration_minutes) || this.data.guidedDuration || 3, loading: false,
      }, () => {
        if (this._disposed || loadId !== this._cardsLoadId || !shouldGuide) return;
        this.loadWorkshopGuideVideo(this.data.activeWorkshop);
        if (this.data.activeWorkshop === "pie") this.refreshPieView();
      });
    } catch (err) {
      if (this._disposed || loadId !== this._cardsLoadId) return;
      const suppress = this.data.perfectionismGuidedMode || this.data.pendingReviewBlocked;
      this.setData({ loading: false, errorMessage: suppress ? "" : "训练卡暂时没有加载成功", errorDetail: suppress ? "" : (err.message || "请检查网络后再试一次。") });
    }
  },

  formatCard(card, index, recommendationSource) {
    const dose = card.minimum_dose || {};
    const durShort = card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "1 次小练习";
    const scenarioText = card.suitable_scene || (card.suitable_for || [])[0] || "适合这次记录中的互动线索";
    return {
      ...card, isPrimary: index === 0, typeLabel: TYPE_LABELS[card.type] || "陪伴练习",
      tagsText: (card.tags || []).filter(isUserFacingTag).slice(0, 3).join("、"),
      durationText: card.duration_minutes ? `${card.duration_minutes} 分钟` : "1 次小练习",
      stampText: card.duration_minutes ? `约${card.duration_minutes}分钟` : "轻起步",
      scenarioText, metaText: `${durShort}，${scenarioText}`,
      altMetaText: `${recommendationSource === "library" ? "可选" : "备选"}，${durShort}`, altScene: firstSentence(card.purpose),
      todayGoal: card.today_goal || (card.steps || [])[0] || "完成一个最容易开始的小动作。",
      anchor15s: card.anchor_15s || "", ifThen: card.if_then || "", hotPhrase: card.hot_phrase || "", calmPhrase: card.calm_phrase || "", planB: card.plan_b || "",
      ageBandsText: Array.isArray(card.age_bands) ? card.age_bands.join("、") : "", theorySource: sanitizeTheorySource(card.theory_source || ""),
      examplePhrase: card.example_phrase || card.example || "", beforePrompt: card.before_note_prompt || card.pre_practice_prompt || "",
      afterPrompt: card.after_note_prompt || card.post_practice_prompt || "", boundaryNotice: card.boundary_notice || "这张卡只是陪伴练习建议，不替代专业咨询或紧急帮助。",
      doseText: formatDose(dose.suggested_frequency, card.duration_minutes), completionText: card.completion_criteria || "完成一个核心步骤，并记录一句练习后的观察。",
      stopText: joinRules(card.stop_rules || card.not_suitable_for || []), recommendationSource, sourceRecommendationId: `${recommendationSource}:${card.id}`,
      stepsList: (card.steps || []).map((text, i) => ({ text, numberText: `${i + 1}` })),
      reflectionPrompt: (card.reflection_questions || [])[0] || "练习后可以简单记一句：这次我先做了什么，情绪有没有一点变化？", feedbackEvaluation: "",
    };
  },

  choosePractice(event) {
    const detail = event.detail || {};
    const cardId = detail.id || event.currentTarget.dataset.id || "";
    const title = detail.title || event.currentTarget.dataset.title || "这张训练卡";
    const card = this.data.cards.find((c) => c.id === cardId);
    if (card) { try { wx.setStorageSync("safehome:selectedTrainingCard", card); } catch (e) {} }
    navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}&card_title=${encodeURIComponent(title)}&diary_id=${encodeURIComponent(this.data.diaryId)}`);
  },
  openRelatedPpCard(event) {
    const ds = (event && event.currentTarget && event.currentTarget.dataset) || {};
    if (ds.id) navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(ds.id)}&card_title=${encodeURIComponent(ds.title || "")}`);
  },
  toggleCardDetails(e) { const id = e.currentTarget.dataset.id || ""; this.setData({ expandedCardId: this.data.expandedCardId === id ? "" : id }); },
  retryLoadCards() { this.loadCards(this.data.tags, this.data.cardIds); },
  noop() {},
  openStageDrawer() { this.setData({ stageDrawerOpen: true }); },
  closeStageDrawer() { this.setData({ stageDrawerOpen: false }); },
  openPhraseFlipTool() { navigateSafe("/pages/hot-topics/index?tab=phrases"); },
  openWorkshopHub() { navigateSafe(`/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(this.data.activeWorkshop || "referee")}`); },
  applyStageThoughtAndClose() { this.applyStageThoughtExample(); this.setData({ stageDrawerOpen: false }); },

  selectChildStage(event) {
    const profile = pf.saveChildStage((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.stage) || "all");
    const rulePresets = ws.getRuleWorkshopPresets(profile.id);
    const patch = {
      activeChildStage: profile.id, activeStageProfile: profile, experimentOptions: profile.microExperiments,
      selectedExperimentId: profile.microExperiments[0].id, safeExperimentOptions: profile.safeExperiments,
      rulePresets,
    };
    if (this.data.selectedSafeExpId !== pf.CUSTOM_SAFE_EXPERIMENT_ID) {
      Object.assign(patch, {
        selectedSafeExpId: profile.safeExperiments[0].id, worryText: profile.safeExperiments[0].worry,
        editingExperimentLogId: "", afterWorrySet: false, afterRecorded: false, afterWorryScore: 0, actualSeverity: 0, actualDistress: 0, actualText: "",
      });
    }
    if (!this.data.userEditedRefereeThought) patch.refereeThought = profile.refereeThought;
    if (!this.data.userEditedFriendComfort) patch.friendComfortText = profile.friendComfort;
    const nextRigid = this.data.userEditedRuleText ? this.data.ruleRigidText : rulePresets.rigidRules[0];
    const nextExc = this.data.userEditedRuleException ? this.data.ruleExceptionText : rulePresets.exceptionClauses[0];
    if (!this.data.userEditedRuleText) { patch.ruleRigidText = nextRigid; patch.ruleDetectedWords = ws.detectRigidWords(nextRigid); }
    if (!this.data.userEditedRuleException) patch.ruleExceptionText = nextExc;
    patch.rulePreviewText = ws.buildFlexibleGuidePreview({ rigidRule: nextRigid, exceptionClause: nextExc });
    this.setData(patch);
  },
  applyStageThoughtExample() {
    const p = this.data.activeStageProfile || pf.getChildStageProfile(this.data.activeChildStage);
    this.setData({ refereeThought: p.refereeThought, userEditedRefereeThought: false, editingThought: false });
  },
  toggleGuideStrip() { this.setData({ guideStripExpanded: !this.data.guideStripExpanded }); },

  switchWorkshop(event) {
    const raw = String(event.currentTarget.dataset.workshop || "referee").trim().toLowerCase();
    const workshop = ws.normalizeWorkshopKey(raw);
    const nextSub = raw === "error_layers" ? "error" : (raw === "rule_to_guide" ? "guide" : this.data.ruleSubMode);
    if (workshop === this.data.activeWorkshop && nextSub === this.data.ruleSubMode) return;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    this.cleanupTimersAndAudio();
    if (this.data.activeWorkshop === "pie") { this.pieCanvasNode = null; this.pieCanvasCtx = null; this.pieCanvasRect = null; }
    this.setData({
      activeWorkshop: workshop, ruleSubMode: nextSub, workshopRelatedCards: this.data.perfectionismGuidedMode ? ws.getWorkshopRelatedCards(workshop) : [],
      guideStripExpanded: false, groundingCompletedNotice: false, breathLeft: 30, breathPhaseKind: "", breathPhaseText: "准备开始",
      currentGuide: pf.WORKSHOP_GUIDES[workshop] || pf.WORKSHOP_GUIDES.referee,
      currentGuideVideoUrl: "", submittingFeedback: false, instantFeedbackMode: "", qualityCheck: {}, instantFeedback: {},
    }, () => {
      if (this._disposed) return;
      this.loadWorkshopGuideVideo(workshop);
      if (workshop === "pie") this.refreshPieView();
    });
  },

  /* ---------- 微练 1：内在裁判调音台 ---------- */
  toggleThoughtEditor() {
    if (this.data.editingThought) {
      pf.saveLatestThought(this.data.refereeThought);
      const saved = pf.saveRefereeRewrite({ quote: this.data.refereeThought, volume: this.data.refereeVolume, reply: this.data.refereeKindReply, note: this.data.refereeNote });
      this.setData({ recentRefereeRewrites: ws.formatRecentRefereeRewrites(saved, 3) });
      this.schedulePerfectionismSync();
    }
    this.setData({ editingThought: !this.data.editingThought });
  },
  toggleExternalizeThought() {
    const next = !this.data.thoughtExternalized;
    if (next) pf.saveLatestThought(this.data.refereeThought);
    this.setData({ thoughtExternalized: next, editingThought: false });
  },
  toggleRefereeSpeech() {
    if (this._disposed) return;
    if (!this.refereeSpeaker) this.refereeSpeaker = createGentleSpeaker();
    if (this.data.refereeSpeaking) {
      this.refereeSpeaker.stop((s) => { if (!this._disposed) this.setData({ refereeSpeaking: s.speaking, refereeSubtitle: s.subtitle }); });
      return;
    }
    const text = this.data.thoughtExternalized
      ? `听见内在裁判在说：${this.data.refereeThought}。现在把音量慢慢拧低。${this.data.refereeKindReply}`
      : `${this.data.refereeThought}。${this.data.refereeKindReply}`;
    this.refereeSpeaker.play({
      audioUrl: "", text,
      onStateChange: (s) => { if (!this._disposed) this.setData({ refereeSpeaking: Boolean(s.speaking), refereeSubtitle: s.subtitle || "" }); },
    });
  },
  onRefereeThoughtInput(e) { this.setData({ refereeThought: e.detail.value, userEditedRefereeThought: true }); },
  onRefereeKindReplyInput(e) { const v = e.detail.value; this.setData({ refereeKindReply: v, userEditedRefereeReply: Boolean(String(v || "").trim()) }); },
  resetRefereeKindReply() { this.setData({ userEditedRefereeReply: false, refereeKindReply: ws.buildRefereeReply(this.data.refereeVolume) }); },
  toggleRefereeHistory() { this.setData({ refereeHistoryOpen: !this.data.refereeHistoryOpen }); },
  applyRefereeVolume(vol, externalize = false) {
    const clamped = Math.max(0, Math.min(10, Math.round(Number(vol) || 0)));
    const patch = {
      refereeVolume: clamped, refereeDialDeg: ws.refereeVolumeToDeg(clamped),
      refereeKindReply: ws.resolveRefereeReplyAfterVolumeChange({ volume: clamped, currentReply: this.data.refereeKindReply, userEdited: this.data.userEditedRefereeReply }),
    };
    if (externalize) patch.thoughtExternalized = true;
    this.setData(patch);
    this.schedulePerfectionismSync();
  },
  onRefereeVolumeChange(e) {
    const vol = Math.max(0, Math.min(10, Math.round(Number(e.detail.value) || 0)));
    if (vol !== this.data.refereeVolume) vibrateLight();
    this.applyRefereeVolume(vol, false);
  },
  setRefereeDialValue(e) { vibrateLight(); this.applyRefereeVolume(e.currentTarget.dataset.value, true); },
  tuneRefereeToThree() { vibrateLight(); this.applyRefereeVolume(3, true); },
  selectExperimentOption(e) { if (e.currentTarget.dataset.id) this.setData({ selectedExperimentId: e.currentTarget.dataset.id }); },
  onRefereeNoteInput(e) { this.setData({ refereeNote: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },

  /* ---------- 微练 2：自我价值饼图 ---------- */
  switchPieMode(e) {
    const mode = e.currentTarget.dataset.mode === "ease" ? "ease" : "now";
    if (mode === this.data.pieMode) return;
    const patch = { pieMode: mode, mergeMode: false, mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" };
    if (mode === "ease" && !this.data.easeEdited) patch.easeSlices = cloneSlices(pf.normalizePieSlices(this.data.nowSlices));
    this.setData(patch, () => this.refreshPieView());
  },
  refreshPieView() {
    const d = this.data;
    const nowBal = pf.describePieBalance(d.nowSlices, d.pieMode === "now" ? d.pulledSliceId : "");
    const easeBal = pf.describePieBalance(d.easeEdited || d.pieMode === "ease" ? d.easeSlices : nowBal.normalized, d.pieMode === "ease" ? d.pulledSliceId : "");
    const activeBal = d.pieMode === "ease" ? easeBal : nowBal;
    const pulledId = activeBal.normalized.some((i) => i.id === d.pulledSliceId) ? d.pulledSliceId : "";
    const finalBal = pf.describePieBalance(activeBal.normalized, pulledId);
    this.pieGeoms = pieCanvas.computePieAngles(finalBal.normalized);
    this.setData({
      activeSlices: finalBal.normalized, easePreviewSlices: easeBal.normalized,
      pieDeltaRows: ws.computePieDeltaRows(nowBal.normalized, easeBal.normalized, d.easeEdited),
      pulledSliceId: pulledId, pulledSliceSummary: finalBal.pulledSummary, pieNowSummary: nowBal.compactSummary,
      pieEaseSummary: d.easeEdited || d.pieMode === "ease" ? easeBal.compactSummary : "切换后将从当前分配开始微调",
    }, () => this.ensurePieCanvas2D(() => this.drawPieCanvas()));
  },
  applyPieSliceMutation(nextSlices, extraPatch = {}, toastTitle = "") {
    const isEase = this.data.pieMode === "ease";
    const patch = { [isEase ? "easeSlices" : "nowSlices"]: nextSlices, ...extraPatch, ...(isEase ? { easeEdited: true } : {}) };
    this.setData(patch, () => { this.refreshPieView(); this.schedulePerfectionismSync(); if (toastTitle) toastNone(toastTitle); });
  },
  togglePieEditor(e) {
    const tab = e.currentTarget.dataset.tab === "merge" ? "merge" : "split";
    const closing = this.data.pieEditorOpen && this.data.pieEditorTab === tab;
    this.setData({ pieEditorOpen: !closing, pieEditorTab: tab, mergeMode: !closing && tab === "merge", mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" });
  },
  closePieEditor() { this.setData({ pieEditorOpen: false, mergeMode: false, mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" }); },
  ensurePieCanvas2D(cb) {
    if (this._disposed || this.data.activeWorkshop !== "pie") return;
    if (this.pieCanvasNode && this.pieCanvasCtx && this.pieCanvasRect) { if (typeof cb === "function") cb(); return; }
    if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#valuePieCanvas").fields({ node: true, size: true, rect: true }).exec((res) => {
      const entry = res && res[0];
      if (this._disposed || this.data.activeWorkshop !== "pie" || !entry || !entry.node) return;
      const w = Math.max(120, Math.round(entry.width || pieCanvas.PIE_CANVAS_SIZE));
      const h = Math.max(120, Math.round(entry.height || pieCanvas.PIE_CANVAS_SIZE));
      const dpr = getDpr();
      entry.node.width = Math.round(w * dpr);
      entry.node.height = Math.round(h * dpr);
      const ctx = entry.node.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.pieCanvasNode = entry.node; this.pieCanvasCtx = ctx;
      this.pieCanvasSize = { width: w, height: h };
      this.pieCanvasRect = { left: entry.left || 0, top: entry.top || 0, width: w, height: h };
      if (typeof cb === "function") cb();
    });
  },
  resolveCanvasTouchPoint(e) {
    const t = (e && e.touches && e.touches[0]) || (e && e.changedTouches && e.changedTouches[0]);
    if (!t) return null;
    if (typeof t.x === "number" && typeof t.y === "number") return { x: t.x, y: t.y };
    if (this.pieCanvasRect && typeof t.clientX === "number" && typeof t.clientY === "number") {
      return { x: t.clientX - this.pieCanvasRect.left, y: t.clientY - this.pieCanvasRect.top };
    }
    this.refreshPieCanvasRect();
    return null;
  },
  onPieTouchStart(e) {
    const pt = this.resolveCanvasTouchPoint(e);
    const slices = this.data.activeSlices || [];
    if (!pt || !slices.length) return;
    const size = Math.min(this.pieCanvasSize.width || pieCanvas.PIE_CANVAS_SIZE, this.pieCanvasSize.height || pieCanvas.PIE_CANVAS_SIZE);
    const center = size / 2;
    const radius = Math.round(size * (pieCanvas.PIE_RADIUS / pieCanvas.PIE_CANVAS_SIZE));
    const bHit = pf.hitTestPieBoundary(slices, pt.x, pt.y, center, radius, 0.28);
    if (bHit) {
      this.pieDrag = { mode: "boundary", boundaryIndex: bHit.boundaryIndex, center, radius, moved: false };
      this.drawPieCanvas("", null, bHit.boundaryIndex);
      return;
    }
    if (!this.pieGeoms.length) return;
    const scale = pieCanvas.PIE_CANVAS_SIZE / size;
    const hit = pieCanvas.hitTestPieSlice(this.pieGeoms, pt.x * scale, pt.y * scale);
    if (!hit) { this.pieDrag = null; return; }
    const baseOffset = this.data.pulledSliceId === hit.id ? 12 : 0;
    this.pieDrag = { mode: "slice", sliceId: hit.id, midAngle: hit.mid, startX: pt.x, startY: pt.y, baseOffset, currentOffset: baseOffset, moved: false };
  },
  onPieTouchMove(e) {
    if (!this.pieDrag) return;
    const pt = this.resolveCanvasTouchPoint(e);
    if (!pt) return;
    if (this.pieDrag.mode === "boundary") {
      const theta = Math.atan2(pt.y - this.pieDrag.center, pt.x - this.pieDrag.center);
      const isEase = this.data.pieMode === "ease";
      const key = isEase ? "easeSlices" : "nowSlices";
      const prev = this.data[key] || this.data.activeSlices || [];
      const next = pf.dragPieBoundary(prev, this.pieDrag.boundaryIndex, theta, pf.PIE_MIN_SLICE_PCT);
      const idx = this.pieDrag.boundaryIndex % Math.max(1, next.length);
      if (Math.floor(Number((prev[idx] || {}).pct) / 5) !== Math.floor(Number((next[idx] || {}).pct) / 5)) vibrateLight();
      this.pieDrag.moved = true;
      this.pieGeoms = pieCanvas.computePieAngles(next);
      const patch = { [key]: next, activeSlices: next, pulledSliceId: "" };
      if (isEase) { patch.easeEdited = true; patch.easePreviewSlices = next; } else if (!this.data.easeEdited) patch.easePreviewSlices = next;
      this.setData(patch, () => this.drawPieCanvas("", null, this.pieDrag ? this.pieDrag.boundaryIndex : -1));
      return;
    }
    const dx = pt.x - this.pieDrag.startX;
    const dy = pt.y - this.pieDrag.startY;
    if (Math.hypot(dx, dy) >= 5) this.pieDrag.moved = true;
    this.pieDrag.currentOffset = Math.max(0, Math.min(20, this.pieDrag.baseOffset + dx * Math.cos(this.pieDrag.midAngle) + dy * Math.sin(this.pieDrag.midAngle)));
    this.drawPieCanvas(this.pieDrag.sliceId, this.pieDrag.currentOffset, -1);
  },
  onPieTouchEnd() {
    if (!this.pieDrag) return;
    const drag = this.pieDrag;
    this.pieDrag = null;
    if (drag.mode === "boundary") { this.refreshPieView(); this.schedulePerfectionismSync(); return; }
    const nextPulled = !drag.moved ? (this.data.pulledSliceId === drag.sliceId ? "" : drag.sliceId) : (drag.currentOffset >= 8 ? drag.sliceId : "");
    this.setData({ pulledSliceId: nextPulled }, () => this.refreshPieView());
  },
  drawPieCanvas(dragSliceId = "", dragOffset = null, activeBoundaryIdx = -1) {
    pieCanvas.drawInteractivePieCanvas(this.pieCanvasCtx, {
      width: this.pieCanvasSize.width || pieCanvas.PIE_CANVAS_SIZE, height: this.pieCanvasSize.height || pieCanvas.PIE_CANVAS_SIZE,
      slices: this.data.activeSlices || [], pulledSliceId: this.data.pulledSliceId, dragSliceId, dragOffset, activeBoundaryIdx,
    });
  },
  exportPiePosterToAlbum() {
    if (this.data.exportingPiePoster || this._disposed) return;
    if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") { toastNone("当前环境暂不支持保存图片"); return; }
    this.setData({ exportingPiePoster: true });
    wx.createSelectorQuery().in(this).select("#valuePieExportCanvas").fields({ node: true, size: true }).exec(async (res) => {
      try {
        const entry = res && res[0];
        if (!entry || !entry.node) { toastNone("画布尚未就绪，请稍后再试"); return; }
        await pieCanvas.savePiePosterToAlbum({
          canvas: entry.node, modeLabel: this.data.pieMode === "ease" ? "想松动一点" : "现在的分配",
          nowSlices: this.data.nowSlices, easeSlices: this.data.easePreviewSlices, easeEdited: this.data.easeEdited,
          note: this.data.pieNote, deltaRows: this.data.pieDeltaRows, page: this,
        });
      } finally { if (!this._disposed) this.setData({ exportingPiePoster: false }); }
    });
  },
  stepPieSlicePercent(e) {
    const id = e.currentTarget.dataset.id;
    const key = this.data.pieMode === "ease" ? "easeSlices" : "nowSlices";
    const cur = (this.data[key] || []).find((i) => i.id === id);
    if (!cur) return;
    vibrateLight();
    const pct = Math.max(pf.PIE_MIN_SLICE_PCT, Math.min(95, Number(cur.pct) + (Number(e.currentTarget.dataset.delta) || 0)));
    this.applyPieSliceMutation(pf.updatePieSlicePercent(this.data[key] || [], id, pct));
  },
  onPieSliceWeightChange(e) {
    const id = e.currentTarget.dataset.id;
    const pct = Math.max(pf.PIE_MIN_SLICE_PCT, Math.min(95, Math.round(Number(e.detail.value) || pf.PIE_MIN_SLICE_PCT)));
    const key = this.data.pieMode === "ease" ? "easeSlices" : "nowSlices";
    const prev = (this.data[key] || []).find((i) => i.id === id);
    if (prev && Math.floor(Number(prev.pct) / 5) !== Math.floor(pct / 5)) vibrateLight();
    this.applyPieSliceMutation(pf.updatePieSlicePercent(this.data[key] || [], id, pct));
  },
  togglePullPieSlice(e) { const id = e.currentTarget.dataset.id || ""; this.setData({ pulledSliceId: this.data.pulledSliceId === id ? "" : id }, () => this.refreshPieView()); },
  addPieRoleSlice(e) { this.appendRoleSliceByLabel(String(e.currentTarget.dataset.role || "").trim()); },
  onCustomRoleInput(e) { this.setData({ customRoleInput: e.detail.value }); },
  addCustomPieRole() {
    const label = String(this.data.customRoleInput || "").trim();
    if (!label) { toastNone("先写一个角色名称"); return; }
    if (this.appendRoleSliceByLabel(label)) this.setData({ customRoleInput: "" });
  },
  appendRoleSliceByLabel(label) {
    if (!label) return false;
    const key = this.data.pieMode === "ease" ? "easeSlices" : "nowSlices";
    const list = pf.normalizePieSlices(this.data[key] || []);
    if (list.length >= 7) { toastNone("最多切分 7 块角色，可先合并两块"); return false; }
    if (list.some((i) => i.label === label)) { toastNone("圆盘里已有这一块"); return false; }
    this.applyPieSliceMutation(pf.normalizePieSlices(list.concat({ id: `role-${Date.now()}-${list.length}`, label, weight: 10, pct: 10, color: pf.PIE_SLICE_COLORS[list.length % pf.PIE_SLICE_COLORS.length] })));
    return true;
  },
  togglePieMergeMode() { this.setData({ mergeMode: !this.data.mergeMode, mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" }); },
  toggleMergeSlicePick(e) {
    const id = e.currentTarget.dataset.id || "";
    if (!id) return;
    const sel = (this.data.mergeSelectedIds || []).slice();
    const idx = sel.indexOf(id);
    if (idx >= 0) sel.splice(idx, 1); else if (sel.length < 2) sel.push(id); else { sel.shift(); sel.push(id); }
    const slices = this.data.activeSlices || [];
    const first = sel.length === 2 ? slices.find((s) => s.id === sel[0]) : null;
    const second = sel.length === 2 ? slices.find((s) => s.id === sel[1]) : null;
    this.setData({ mergeSelectedIds: sel, mergeSelectedMap: buildSelectedMap(sel), mergeCustomLabel: first && second ? `${first.label}与${second.label}` : "" });
  },
  onMergeLabelInput(e) { this.setData({ mergeCustomLabel: e.detail.value }); },
  confirmMergePieSlices() {
    const sel = this.data.mergeSelectedIds || [];
    if (sel.length !== 2) return;
    const key = this.data.pieMode === "ease" ? "easeSlices" : "nowSlices";
    const res = pf.mergePieSlices(this.data[key], sel[0], sel[1], this.data.mergeCustomLabel);
    this.applyPieSliceMutation(res.slices, { pulledSliceId: res.mergedId, pieEditorOpen: false, mergeMode: false, mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" }, "已合并为一块");
  },
  onPieNoteInput(e) { this.setData({ pieNote: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },

  /* ---------- 微练 3：微瑕小实验 ---------- */
  selectSafeExperiment(e) {
    const id = e.currentTarget.dataset.id || "";
    if (id === this.data.selectedSafeExpId) return;
    const opts = Array.isArray(this.data.safeExperimentOptions) && this.data.safeExperimentOptions.length ? this.data.safeExperimentOptions : pf.SAFE_EXPERIMENT_OPTIONS;
    const matched = opts.find((i) => i.id === id);
    if (!matched && id !== pf.CUSTOM_SAFE_EXPERIMENT_ID) return;
    const isDef = [...opts, ...pf.SAFE_EXPERIMENT_OPTIONS].some((i) => i.worry === this.data.worryText);
    this.setData({
      selectedSafeExpId: id, worryText: matched ? matched.worry : (isDef ? "" : this.data.worryText),
      editingExperimentLogId: "", afterRecorded: false, afterWorrySet: false, actualSeverity: 0, actualDistress: 0, afterWorryScore: 0, actualText: "", instantFeedbackMode: "",
    });
  },
  onCustomSafeExpLabelInput(e) { this.setData({ customSafeExpLabel: e.detail.value, instantFeedbackMode: "" }); },
  loadExperimentLogById(logId, { scroll = false } = {}) {
    if (!logId) return false;
    const raw = pf.filterExperimentLogs(pf.loadPracticeLogs(), 20).find((i) => i.id === logId);
    if (!raw) return false;
    const rec = ws.normalizeExperimentEntry(raw);
    this.selectChildStage({ currentTarget: { dataset: { stage: rec.childStage || "all" } } });
    this.setData({
      editingExperimentLogId: rec.id, selectedSafeExpId: rec.isCustomExperiment ? pf.CUSTOM_SAFE_EXPERIMENT_ID : rec.experimentId,
      customSafeExpLabel: rec.isCustomExperiment ? rec.title : "",
      expectedSeverity: rec.expectedSeverity, expectedDistress: rec.expectedDistress, worryScore: rec.worryScore, worryText: rec.worryText || "",
      afterRecorded: rec.afterRecorded, afterWorrySet: rec.afterWorrySet, actualSeverity: rec.actualSeverity, actualDistress: rec.actualDistress,
      afterWorryScore: rec.afterWorryScore, actualText: rec.actualText || "", instantFeedbackMode: "",
    }, () => { if (scroll && typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") wx.pageScrollTo({ selector: "#safe-experiment-form", duration: 0 }); });
    return true;
  },
  editExperimentLogActual(e) {
    if (!this.data.submittingFeedback) this.loadExperimentLogById(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id, { scroll: true });
  },
  onExpectedSeverityChange(e) { const v = Number(e.detail.value); this.setData({ expectedSeverity: v, worryScore: v }); },
  onWorryScoreChange(e) { this.onExpectedSeverityChange(e); },
  onExpectedDistressChange(e) { this.setData({ expectedDistress: Number(e.detail.value) }); },
  onActualSeverityChange(e) { const v = Number(e.detail.value); this.setData({ actualSeverity: v, afterWorryScore: v, afterRecorded: true, afterWorrySet: true }); },
  onAfterWorryScoreChange(e) { this.onActualSeverityChange(e); },
  onActualDistressChange(e) { this.setData({ actualDistress: Number(e.detail.value), afterRecorded: true, afterWorrySet: true }); },
  onWorryTextInput(e) { this.setData({ worryText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  onActualTextInput(e) { this.setData({ actualText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },

  /* ---------- 微练 4：先降温再书写 ---------- */
  onUpTempChange(e) {
    const val = Number(e.detail.value);
    const shouldGround = val >= 8;
    if (shouldGround) this.stopBreathTimer(); else this.stopGroundingTimer();
    this.setData({ upTemp: val, groundingActive: shouldGround, groundingLeft: shouldGround ? 60 : this.data.groundingLeft, groundingCompletedNotice: shouldGround ? false : this.data.groundingCompletedNotice });
  },
  stopGroundingTimer() {
    if (this.groundingTimer) { clearInterval(this.groundingTimer); this.groundingTimer = null; }
    if (!this._disposed && this.data.groundingRunning) this.setData({ groundingRunning: false });
  },
  toggleGroundingTimer() {
    if (this.data.groundingRunning) { this.stopGroundingTimer(); return; }
    this.setData({ groundingRunning: true, groundingLeft: this.data.groundingLeft <= 0 ? 60 : this.data.groundingLeft });
    this.groundingTimer = setInterval(() => {
      if (this._disposed) { clearInterval(this.groundingTimer); this.groundingTimer = null; return; }
      const next = this.data.groundingLeft - 1;
      if (next <= 0) { this.stopGroundingTimer(); this.setData({ groundingLeft: 0, groundingActive: false, groundingCompletedNotice: true }); return; }
      this.setData({ groundingLeft: next });
    }, 1000);
  },
  dismissGroundingPause() { this.stopGroundingTimer(); this.setData({ groundingActive: false, groundingCompletedNotice: true }); },
  toggleBodyPart(e) {
    const part = e.currentTarget.dataset.part || "";
    if (!part) return;
    const cur = this.data.selectedBodyParts || [];
    const next = cur.includes(part) ? cur.filter((i) => i !== part) : cur.concat(part);
    this.setData({ selectedBodyParts: next, selectedBodyMap: buildSelectedMap(next) });
  },
  stopBreathTimer() {
    if (this.breathTimer) { clearInterval(this.breathTimer); this.breathTimer = null; }
    if (!this._disposed && this.data.breathRunning) this.setData({ breathRunning: false, breathPhaseKind: "" });
  },
  toggleBreathCountdown() {
    if (this.data.breathRunning) { this.stopBreathTimer(); return; }
    this.setData({ breathRunning: true, breathLeft: this.data.breathLeft <= 0 ? 30 : this.data.breathLeft, breathPhaseKind: "inhale", breathPhaseText: "慢慢吸气（4 秒）" });
    this.breathTimer = setInterval(() => {
      if (this._disposed) { clearInterval(this.breathTimer); this.breathTimer = null; return; }
      const next = this.data.breathLeft - 1;
      if (next <= 0) { this.stopBreathTimer(); this.setData({ breathLeft: 0, breathPhaseKind: "", breathPhaseText: "已完成 30 秒呼吸" }); return; }
      const inhale = (30 - next) % 10 < 4;
      this.setData({ breathLeft: next, breathPhaseKind: inhale ? "inhale" : "exhale", breathPhaseText: inhale ? "慢慢吸气（4 秒）" : "拉长呼气（6 秒）" });
    }, 1000);
  },
  onFriendComfortInput(e) { this.setData({ friendComfortText: e.detail.value, userEditedFriendComfort: true }); },
  flipComfortToSelf() {
    if (this.flipTimer) clearTimeout(this.flipTimer);
    const parts = this.data.selectedBodyParts || [];
    const auto = parts.length ? `此刻情绪在 ${this.data.upTemp} 分，${parts.join("、")}，我确实觉得不好受。` : `此刻情绪在 ${this.data.upTemp} 分，我心里确实绷得很紧。`;
    this.setData({ flippedToSelf: true, flipTransitioning: true, selfNoticeText: this.data.selfNoticeText || auto, selfKindText: ws.flipFriendToSelf(this.data.friendComfortText) });
    this.flipTimer = setTimeout(() => { this.flipTimer = null; if (!this._disposed) this.setData({ flipTransitioning: false }); }, 180);
  },
  onSelfNoticeInput(e) { this.setData({ selfNoticeText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  onSelfCommonInput(e) { this.setData({ selfCommonText: e.detail.value }); },
  onSelfKindInput(e) { this.setData({ selfKindText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },

  /* ---------- 微练 5：规则松动与失误三层拆解 ---------- */
  switchRuleSubMode(e) { const m = e.currentTarget.dataset.mode === "error" ? "error" : "guide"; if (m !== this.data.ruleSubMode) this.setData({ ruleSubMode: m, instantFeedbackMode: "" }); },
  applyRuleFields(rigid, exc, extra = {}) {
    this.setData({
      ruleRigidText: rigid, ruleExceptionText: exc, ruleDetectedWords: ws.detectRigidWords(rigid),
      rulePreviewText: ws.buildFlexibleGuidePreview({ rigidRule: rigid, exceptionClause: exc }), ...extra,
    });
  },
  pickRulePreset(e) { const t = String(e.currentTarget.dataset.text || "").trim(); if (t) this.applyRuleFields(t, this.data.ruleExceptionText, { userEditedRuleText: false, instantFeedbackMode: "" }); },
  onRuleRigidInput(e) { this.applyRuleFields(e.detail.value, this.data.ruleExceptionText, { userEditedRuleText: true, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  pickRuleException(e) { const t = String(e.currentTarget.dataset.text || "").trim(); if (t) this.applyRuleFields(this.data.ruleRigidText, t, { userEditedRuleException: false, instantFeedbackMode: "" }); },
  onRuleExceptionInput(e) { this.applyRuleFields(this.data.ruleRigidText, e.detail.value, { userEditedRuleException: true, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  onErrorFactInput(e) { this.setData({ errorFactText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  toggleErrorLoad(e) {
    const load = String(e.currentTarget.dataset.load || "").trim();
    if (!load) return;
    const cur = this.data.errorSelectedLoads || [];
    const next = cur.includes(load) ? cur.filter((i) => i !== load) : cur.concat(load);
    this.setData({ errorSelectedLoads: next, errorSelectedLoadsMap: buildSelectedMap(next), errorLoadsText: next.join(" / ") });
  },
  onErrorConvictionInput(e) { this.setData({ errorConvictionText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  toggleStripErrorConviction() { vibrateLight(); this.setData({ errorConvictionStripped: !this.data.errorConvictionStripped }); },
  onErrorNextStepInput(e) { this.setData({ errorNextStepText: e.detail.value, ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  toggleRuleHistory() { this.setData({ ruleHistoryOpen: !this.data.ruleHistoryOpen }); },

  /* ---------- 微练 6：睡前合上今天 ---------- */
  updateBedtimeState(patch = {}) {
    const worryText = patch.bedtimeWorryText !== undefined ? patch.bedtimeWorryText : this.data.bedtimeWorryText;
    const steadyThing = patch.bedtimeSteadyText !== undefined ? patch.bedtimeSteadyText : this.data.bedtimeSteadyText;
    const drawerPut = patch.bedtimeDrawerPut !== undefined ? patch.bedtimeDrawerPut : this.data.bedtimeDrawerPut;
    this.setData({ ...patch, bedtimeSlip: ws.buildBedtimeClosureSlip({ worryText, steadyThing, drawerPut }) });
  },
  pickBedtimeWorry(e) { const t = String(e.currentTarget.dataset.text || "").trim(); if (t) this.updateBedtimeState({ bedtimeWorryText: t, userEditedBedtimeWorry: false, instantFeedbackMode: "" }); },
  onBedtimeWorryInput(e) { const v = e.detail.value; this.updateBedtimeState({ bedtimeWorryText: v, userEditedBedtimeWorry: Boolean(String(v || "").trim()), ...(String(v || "").trim() ? {} : { bedtimeDrawerPut: false }), ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  toggleBedtimeDrawer() {
    if (!this.data.bedtimeDrawerPut && !String(this.data.bedtimeWorryText || "").trim()) { toastNone("请先选或写一件今晚打转的小事"); return; }
    vibrateLight();
    this.updateBedtimeState({ bedtimeDrawerPut: !this.data.bedtimeDrawerPut });
  },
  pickBedtimeSteady(e) { const t = String(e.currentTarget.dataset.text || "").trim(); if (t) this.updateBedtimeState({ bedtimeSteadyText: t, userEditedBedtimeSteady: false, instantFeedbackMode: "" }); },
  onBedtimeSteadyInput(e) { const v = e.detail.value; this.updateBedtimeState({ bedtimeSteadyText: v, userEditedBedtimeSteady: Boolean(String(v || "").trim()), ...(this.data.instantFeedbackMode === "quality" ? { instantFeedbackMode: "" } : {}) }); },
  toggleBedtimeHistory() { this.setData({ bedtimeHistoryOpen: !this.data.bedtimeHistoryOpen }); },

  /* ---------- 提交与即时反馈 ---------- */
  dismissQualityPrompt() { this.setData({ instantFeedbackMode: "" }); },
  submitForcePractice() { this.completePerfectionismPractice(true); },

  buildWorkshopSubmissionPayload() {
    const spec = ws.buildWorkshopSubmissionSpec(this.data);
    if (!spec) return null;
    const { effects } = spec;
    return {
      text: spec.text, hasUserFreeText: spec.hasUserFreeText, scene: spec.scene, intensity: spec.intensity, thought: spec.thought, behavior: spec.behavior,
      saveLocal: () => {
        if (spec.workshop === "referee") {
          pf.saveLatestThought(effects.latestThought);
          const rewrites = pf.saveRefereeRewrite(effects.refereeRewrite);
          pf.appendPracticeLog(effects.practiceLog);
          this.setData({ recentRefereeRewrites: ws.formatRecentRefereeRewrites(rewrites, 3) });
          return true;
        }
        if (spec.workshop === "pie") {
          const snapshots = pf.savePieSnapshot(effects.pieSnapshot);
          pf.appendPracticeLog(effects.practiceLog);
          this.setData({ pieSnapshots: snapshots });
          return true;
        }
        if (spec.workshop === "experiment") {
          const record = effects.editingExperimentLogId
            ? pf.saveExperimentLogActual(effects.editingExperimentLogId, effects.experimentEntry)
            : pf.appendPracticeLog(effects.experimentEntry);
          if (!record) { toastNone("这条记录已不在近期记录中，请重新选择"); return false; }
          this.setData({ recentExperimentLogs: loadRecentEvidenceLogs(3), editingExperimentLogId: "" });
          return true;
        }
        if (spec.workshop === "rule") {
          const saved = pf.saveRuleRewrite(effects.ruleRewrite);
          pf.appendPracticeLog(effects.practiceLog);
          this.setData({ recentRuleRewrites: ws.formatRecentRuleRewrites(saved, 3) });
          return true;
        }
        if (spec.workshop === "bedtime") {
          const saved = pf.saveBedtimeClosure(effects.bedtimeClosure);
          pf.appendPracticeLog(effects.practiceLog);
          this.setData({ recentBedtimeClosures: ws.formatRecentBedtimeClosures(saved, 3) });
          return true;
        }
        pf.saveCoolDownNote(effects.coolDownNote);
        pf.appendPracticeLog(effects.practiceLog);
        return true;
      },
    };
  },

  async completePerfectionismPractice(forceArg) {
    const force = forceArg === true;
    if (this.data.submittingFeedback || this._disposed) return;
    const workshop = this.data.activeWorkshop;
    const session = captureAuthSession();
    const reqId = this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    const payload = this.buildWorkshopSubmissionPayload();
    if (!payload) {
      toastNone(workshop === "rule" ? (this.data.ruleSubMode === "error" ? "请先写下客观发生的小事" : "请先写下或点选一条死规条") : (workshop === "bedtime" ? "请先选或写一件今晚小事或做稳的事" : "请先写一件安全低后果小事"));
      return;
    }
    this.setData({ submittingFeedback: true });
    try {
      const review = await requestWritingFeedback(api, {
        kind: `pp_${workshop}`, text: payload.text, scene: payload.scene, intensity: payload.intensity, thought: payload.thought, behavior: payload.behavior,
      });
      if (this._disposed || reqId !== this._feedbackReqId || this.data.activeWorkshop !== workshop || !isCurrentAuthSession(session)) return;
      if (review.crisisIntercept && review.safetyGuidance) {
        if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
          safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high", risk_level: "high" });
        }
        this.setData({ instantFeedbackMode: "crisis", crisisGuidance: review.safetyGuidance, feedbackBoundaryNote: review.boundaryNote });
        return;
      }
      if (!force && payload.hasUserFreeText && review.qualityCheck && review.qualityCheck.needsDetail) {
        this.setData({ instantFeedbackMode: "quality", qualityCheck: review.qualityCheck });
        return;
      }
      if (payload.saveLocal() === false) return;
      this.schedulePerfectionismSync();
      this.setData({ instantFeedbackMode: "feedback", instantFeedback: review.feedback, feedbackBoundaryNote: review.boundaryNote });
      toastNone("已记下这次尝试");
    } catch (err) {
      if (!this._disposed && reqId === this._feedbackReqId && this.data.activeWorkshop === workshop) toastNone((err && err.message) || "回应暂时未能生成，请稍后再试");
    } finally {
      if (!this._disposed && reqId === this._feedbackReqId) this.setData({ submittingFeedback: false });
    }
  },

  goReviewPage() { navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=review"); },
  goDiary() { navigateSafe("/pages/diary-form/index"); },

  async submitTrainingFeedback(event) {
    const cardId = event.currentTarget.dataset.id || "";
    const evaluation = event.detail.evaluation;
    const card = this.data.cards.find((item) => item.id === cardId);
    if (!card || this.data.feedbackEvaluationSaving || this._disposed) return;
    this.setData({ feedbackEvaluationSaving: true });
    try {
      await api.createFeedbackLedgerEntry({
        source_type: "training_recommendation", source_id: cardId, content_version: card.version || card.sourceRecommendationId || cardId,
        evaluation, idempotency_key: `training:${cardId}:${Date.now()}`,
      });
      if (this._disposed) return;
      let cards = this.data.cards.map((item) => ({ ...item, feedbackEvaluation: item.id === cardId ? evaluation : item.feedbackEvaluation }));
      let expandedCardId = this.data.expandedCardId;
      if (["does_not_match", "uncomfortable"].includes(evaluation) && cards.length > 1 && cards[0].id === cardId) {
        cards = [...cards.slice(1), cards[0]].map((item, index) => ({ ...item, isPrimary: index === 0 }));
        if (expandedCardId === cardId) expandedCardId = cards[0].id;
      }
      this.setData({ ...splitCards(cards), expandedCardId });
      toastNone(evaluation === "uncomfortable" ? "已停止优先推荐并等待人工复核" : "已记录你的核对");
    } catch (error) {
      if (!this._disposed) toastNone(error.message || "暂时没能保存");
    } finally {
      if (!this._disposed) this.setData({ feedbackEvaluationSaving: false });
    }
  },
});
