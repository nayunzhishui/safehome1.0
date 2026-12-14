// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
// 独立工坊分包核心页：承载完整 10 套循证互动工坊三阶深度系列化（入门 / 深化 / 沉淀）。

const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { getUiThemeClass } = require("../../../../utils/uiTheme");
const safetyState = require("../../../../utils/safetyState");
const pf = require("../../../../utils/perfectionismFlow");
const ws = require("../../../../utils/perfectionismWorkshops");
const { requestWritingFeedback, createGentleSpeaker } = require("../../../../utils/companionGuides");
const engine = require("../../utils/workshopSeriesEngine");
const ext = require("../../utils/workshopExtensionEngine");
const visuals = require("../../utils/workshopVisuals");
const inkStageHelper = require("../../utils/workshopInkStage");
const extHandlers = require("./extensionHandlers");

const api = createSafeHomeApi();
const PINNED_SOOTHE_KEY = "safehome:perfectionismPinnedSootheId";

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
  if (!url || typeof wx === "undefined" || typeof wx.navigateTo !== "function") return;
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
function cloneSlices(list) { return (list || []).map((item) => ({ ...item })); }
function buildSelectedMap(list) { const m = {}; (list || []).forEach((item) => { m[item] = true; }); return m; }
function loadRecentEvidenceLogs(limit = 5) { return pf.filterExperimentLogs(pf.loadPracticeLogs(), limit).map(ws.formatExperimentEvidenceRow); }
function hydrateWeights(map, prefix) {
  if (!map || typeof map !== "object") return null;
  const keys = Object.keys(map).filter((k) => Number(map[k]) > 0);
  if (keys.length < 2) return null;
  return pf.normalizePieSlices(keys.map((label, i) => ({
    id: `${prefix}-${i}`, label, weight: Number(map[label]) || 10, pct: Number(map[label]) || 10, color: pf.PIE_SLICE_COLORS[i % pf.PIE_SLICE_COLORS.length],
  })));
}
function readPinnedSootheId() {
  try {
    if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") {
      return String(wx.getStorageSync(pf.scopedStorageKey(PINNED_SOOTHE_KEY)) || "");
    }
  } catch (e) {}
  return "";
}
function writePinnedSootheId(id) {
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
      wx.setStorageSync(pf.scopedStorageKey(PINNED_SOOTHE_KEY), String(id || ""));
    }
  } catch (e) {}
}

function computePrimarySubmitState(data) {
  const extState = extHandlers.computeExtensionPrimarySubmitState(data);
  if (extState) return extState;
  const w = data.activeWorkshop;
  const t = data.activeTier;
  if (t === "l3") return { showPrimarySubmit: false, primarySubmitLabel: "" };
  if (w === "experiment" && t === "l2") return { showPrimarySubmit: false, primarySubmitLabel: "" };
  if (w === "referee") {
    return { showPrimarySubmit: true, primarySubmitLabel: t === "l2" ? "保存保护初衷拆解并看回应" : "保存并看回应" };
  }
  if (w === "pie") {
    return { showPrimarySubmit: true, primarySubmitLabel: t === "l2" ? "保存 15 分钟微预算并看回应" : "保存这张价值饼图并看回应" };
  }
  if (w === "experiment") {
    const label = !data.afterRecorded && !data.actualText && !data.editingExperimentLogId ? "立下小实验，稍后补记" : "保存并看回应";
    return { showPrimarySubmit: true, primarySubmitLabel: label };
  }
  if (w === "up") {
    if (t === "l2") return { showPrimarySubmit: true, primarySubmitLabel: "保存身体刹车信号卡并看回应" };
    return { showPrimarySubmit: true, primarySubmitLabel: data.groundingActive ? "记录本次先着陆降温" : "保存并看回应" };
  }
  if (w === "phrases") {
    return { showPrimarySubmit: true, primarySubmitLabel: t === "l2" ? "生成专属翻卡并看回应" : "记下这次翻卡练习并看回应" };
  }
  return { showPrimarySubmit: true, primarySubmitLabel: "保存并看回应" };
}

const initStage = pf.getChildStageProfile("all");
const initNowBal = pf.describePieBalance(pf.PIE_INITIAL_NOW, "mother");
const initPieObs = engine.describePieTierObservation(initNowBal.normalized, "mother");
const initPieCandidates = engine.extractNonParentingCandidates(initNowBal.normalized, initNowBal.normalized, false);
const initBudgetRole = initPieCandidates[0].label;
const initBudgetSuggestions = engine.getMicroBudgetSuggestionsForRole(initBudgetRole);
const initLadder = engine.getExperimentLadderByStage(initStage.id, "mild");
const initReducedMotion = inkStageHelper.detectReducedMotion();
const initBodyHotspot = engine.UP_BODY_HOTSPOTS[2] || engine.UP_BODY_HOTSPOTS[0];

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    quietSafetyLocked: initReducedMotion,
    upCrisisLocked: false,
    compareCrisisLocked: false,
    repairCrisisLocked: false,
    quietSafetyReason: initReducedMotion ? "reduced_motion" : "",
    reducedMotion: initReducedMotion,
    dk09Hotlines: inkStageHelper.DK09_CRISIS_HOTLINES,
    showPendingPreviewBanner: false,
    pendingPreviewBannerText: "",
    pendingReviewBlocked: false,
    pendingReviewBlockedNotice: "",
    cloudSyncNote: "",

    childStageOptions: pf.CHILD_STAGE_OPTIONS,
    activeChildStage: initStage.id,
    activeStageProfile: initStage,
    stageDrawerOpen: false,

    workshopCatalog: engine.WORKSHOP_CATALOG,
    bridgeWorkshops: engine.BRIDGE_WORKSHOPS,
    tierOptions: engine.TIER_OPTIONS,
    activeWorkshop: "referee",
    activeTier: "l1",
    workshopTitle: "内在裁判调音台",
    workshopDuration: 3,
    guideStripExpanded: false,
    currentGuide: pf.WORKSHOP_GUIDES.referee,
    workshopRelatedCards: [],

    workshopMastery: {},
    currentMasterySummary: engine.formatMasterySummary({}, "referee"),
    showPrimarySubmit: true,
    primarySubmitLabel: "保存并看回应",

    // 工坊 1：内在裁判调音台
    refereePresetOptions: engine.REFEREE_PRESET_OPTIONS,
    refereeKindReplyOptions: engine.REFEREE_KIND_REPLY_OPTIONS,
    refereeThought: initStage.refereeThought,
    userEditedRefereeThought: false,
    editingThought: false,
    thoughtExternalized: false,
    refereeSpeaking: false,
    refereeSubtitle: "",
    refereeInitialVolume: 10,
    refereeVolume: 10,
    refereeDialDeg: ws.refereeVolumeToDeg(10),
    refereeDialTicks: ws.REFEREE_DIAL_TICKS,
    refereeDialPresets: ws.REFEREE_DIAL_PRESETS,
    refereeKindReply: ws.buildRefereeReply(10),
    userEditedRefereeReply: false,
    experimentOptions: initStage.microExperiments,
    selectedExperimentId: initStage.microExperiments[0].id,
    refereeNote: "",
    cftWorryPresets: engine.CFT_WORRY_PRESETS,
    cftThankPresets: engine.CFT_THANK_PRESETS,
    cftDecisionPresets: engine.CFT_DECISION_PRESETS,
    cftWorryText: engine.CFT_WORRY_PRESETS[0],
    cftThankText: engine.CFT_THANK_PRESETS[0],
    cftDecisionText: engine.CFT_DECISION_PRESETS[0],
    cftSynthesizedReply: engine.buildCftProtectiveResponse({
      worry: engine.CFT_WORRY_PRESETS[0],
      thanks: engine.CFT_THANK_PRESETS[0],
      decision: engine.CFT_DECISION_PRESETS[0],
    }),
    cftClearedLayers: { worry: false, thanks: false, decision: false },
    cftMistWave: visuals.buildRefereeMistWaveState({ clearedLayers: {}, quietSafetyLocked: initReducedMotion }),
    recentRefereeRewrites: [],
    refereeThemesSummary: engine.summarizeRecurringCriticThemes([]),
    refereeNoiseGauge: visuals.buildRefereeNoiseGauge(null),
    fadedCriticThemesMap: {},
    activeCriticThemeKey: "",
    activeCriticThemePreview: null,

    // 工坊 2：自我价值饼图
    pieMode: "now",
    pieTemplates: engine.PIE_BASELINE_TEMPLATES,
    nowSlices: cloneSlices(initNowBal.normalized),
    easeSlices: cloneSlices(initNowBal.normalized),
    easePreviewSlices: cloneSlices(initNowBal.normalized),
    easeEdited: false,
    pieDeltaRows: [],
    activeSlices: initNowBal.normalized,
    pulledSliceId: "mother",
    pieObservationText: initPieObs.text,
    pieNowSummary: initNowBal.compactSummary,
    pieEaseSummary: "切换后将从当前分配开始微调",
    pieEditorOpen: false,
    pieEditorTab: "split",
    piePresetRoles: pf.PIE_PRESET_ROLES,
    customRoleInput: "",
    mergeMode: false,
    mergeSelectedIds: [],
    mergeSelectedMap: {},
    mergeCustomLabel: "",
    pieNote: "",
    exportingPiePoster: false,
    pieBudgetCandidates: initPieCandidates,
    pieBudgetRole: initBudgetRole,
    pieBudgetSuggestions: initBudgetSuggestions,
    pieBudgetActivity: initBudgetSuggestions[0],
    pieBudgetDays: engine.PIE_MICRO_BUDGET_DAYS,
    piePaperSlots: engine.PIE_PAPER_TIME_SLOTS,
    pieBudgetDay: engine.PIE_MICRO_BUDGET_DAYS[0],
    pieSealStamped: false,
    pieBudgetSyncAnchor: true,
    pieBudgetAnchors: [],
    pieSnapshots: [],
    pieCompareBaseIndex: null,
    pieComparison: engine.buildPieSnapshotComparison([]),
    pieComparisonBars: visuals.buildPieComparisonBarData(null),
    pieCurtainPct: 55,
    pieLooseningArc: visuals.buildPieLooseningArc(null, 55),

    // 工坊 3：微瑕小实验
    safeExperimentOptions: engine.W13_SAFE_EXPERIMENTS,
    selectedSafeExpId: engine.W13_SAFE_EXPERIMENTS[0].id,
    customSafeExpLabel: "",
    editingExperimentLogId: "",
    expectedSeverity: 7,
    expectedDistress: 7,
    actualSeverity: 0,
    actualDistress: 0,
    afterRecorded: false,
    worryScore: 7,
    afterWorryScore: 0,
    afterWorrySet: false,
    worryText: engine.W13_SAFE_EXPERIMENTS[0].worry,
    actualText: "",
    expGapBars: visuals.buildExperimentGapBarData({ expectedSeverity: 7, expectedDistress: 7, afterRecorded: false }),
    recentExperimentLogs: [],
    expLadderBand: "mild",
    expLadderDialValue: 3,
    expLadderRuler: visuals.buildExperimentLadderRuler(3),
    expLadder: initLadder,
    selectedLadderItemId: initLadder.items[0] ? initLadder.items[0].id : "",
    expGapSummary: engine.summarizeExperimentExpectancyGap([]),
    expAvgBars: visuals.buildExperimentGapBarData({ expectedSeverity: 0, expectedDistress: 0, afterRecorded: false }),
    quickCloseExpId: "",
    quickCloseActualSeverity: 1,
    quickCloseActualDistress: 2,
    quickCloseScoreChoices: [0, 1, 2, 3, 5],

    // 工坊 4：先降温再对自己说
    upTemp: 6,
    groundingActive: false,
    groundingRunning: false,
    groundingLeft: 60,
    groundingCompletedNotice: false,
    groundingSteps: pf.GROUNDING_STEPS,
    bodyTensionOptions: pf.BODY_TENSION_OPTIONS,
    selectedBodyParts: ["胸口发紧"],
    selectedBodyMap: buildSelectedMap(["胸口发紧"]),
    breathRunning: false,
    breathLeft: 30,
    breathPhaseKind: "",
    breathPhaseText: "准备开始",
    friendComfortPresets: engine.FRIEND_COMFORT_PRESETS,
    commonHumanityChips: engine.COMMON_HUMANITY_CHIPS,
    friendComfortText: engine.FRIEND_COMFORT_PRESETS[0].text,
    userEditedFriendComfort: false,
    flippedToSelf: false,
    flipTransitioning: false,
    selfNoticeText: "",
    selfCommonText: engine.COMMON_HUMANITY_CHIPS[0].text,
    selfKindText: "",
    brakeSignalOptions: engine.BRAKE_SIGNAL_OPTIONS,
    brakeActionOptions: engine.BRAKE_ACTION_OPTIONS,
    brakePlanBOptions: engine.BRAKE_PLAN_B_OPTIONS,
    brakeSignalText: engine.BRAKE_SIGNAL_OPTIONS[0],
    brakeActionText: engine.BRAKE_ACTION_OPTIONS[0],
    brakePlanBText: engine.BRAKE_PLAN_B_OPTIONS[0],
    upBodyHotspots: engine.UP_BODY_HOTSPOTS,
    activeBodyHotspotId: initBodyHotspot ? initBodyHotspot.id : "chest",
    activeBodyHotspot: initBodyHotspot,
    upBrakeAnchors: [],
    pinnedSootheId: "",
    soothingLibrary: [],
    sootheDeckIndex: 0,
    currentSootheCard: null,
    sootheSpeaking: false,
    sootheSubtitle: "",
    sootheActiveText: "",

    // 工坊 5：气话换法翻卡
    phraseScenesMeta: engine.FALLBACK_PHRASE_SCENES,
    phraseScenes: engine.FALLBACK_PHRASE_SCENES.map((s) => s.scene),
    phraseFilterScenes: ["全部", ...engine.FALLBACK_PHRASE_SCENES.map((s) => s.scene)],
    activePhraseScene: "全部",
    phrasesSavedOnly: false,
    allSwaps: engine.FALLBACK_PHRASE_SWAPS,
    allPhrases: [],
    customSwapCards: [],
    sceneSwaps: [],
    swapIndex: 0,
    swapIndexDisplay: "01",
    swapTotalDisplay: "01",
    currentSwap: null,
    swapFlipped: false,
    swapFlipping: false,
    swapSpeaking: false,
    swapSubtitle: "",
    tonightPhrases: [],
    currentSwapSaved: false,
    sceneReplyGuides: engine.collectSceneReplyGuides(engine.FALLBACK_PHRASE_SCENES, "全部"),
    recentDiarySnippets: [],
    diarySnippetsNotice: "登录后可一键带入近期日记里的原话，现在也可以直接写下常脱口而出的那一句。",
    customPhraseScene: engine.FALLBACK_PHRASE_SCENES[0].scene,
    customRawPhrase: "",
    customBetterPhrase: "",
    customCraftFlipped: false,
    customCraftFlipping: false,
    customInhaleFlash: false,
    customSaveTonight: true,
    customPhraseSuggestions: [],
    phraseFollowupItems: [],
    followupDeckIndex: 0,
    currentFollowupCard: null,
    followupCardFlipped: false,
    effectivePhrases: [],

    // 扩展工坊（6 到 10 号）初始状态
    ...extHandlers.createExtensionInitialData(initStage),

    // 提交与即时回应
    isGuest: !isLoggedIn(),
    currentL3Empty: true,
    feedbackSecondaryLabel: "",
    submittingFeedback: false,
    instantFeedbackMode: "",
    crisisGuidance: { title: "", message: "", steps: [], hotlines: [] },
    qualityCheck: {},
    instantFeedback: {},
    feedbackBoundaryNote: "这份即时回应仅用于日常陪伴与自我观察，不替代专业心理评估或医疗服务。",
  },

  activeCountdownTimer: null,
  activeCountdownKind: "",
  flipTimer: null,
  swapFlipTimer: null,
  craftFlipTimer: null,
  inhaleTimer: null,
  cloudSyncTimer: null,
  _cloudSyncPending: false,
  pieRectTimer: null,
  refereeSpeaker: null,
  swapSpeaker: null,
  sootheSpeaker: null,
  inkStage: null,
  _unsubscribeSafety: null,
  _followupTouchX: null,
  pieGeoms: [],
  pieDrag: null,
  pieCanvasRect: null,
  pieCanvasNode: null,
  pieCanvasCtx: null,
  pieCanvasSize: { width: visuals.PIE_CANVAS_SIZE, height: visuals.PIE_CANVAS_SIZE },

  computeQuietSafetyLocked(overrideData = null) {
    const merged = overrideData ? { ...this.data, ...overrideData } : this.data;
    return inkStageHelper.evaluateQuietSafetyLock({
      data: merged,
      safetyState,
      reducedMotion: merged.reducedMotion,
    }).locked;
  },

  buildQuietSafetyPatch(overrideData = null) {
    const merged = overrideData ? { ...this.data, ...overrideData } : this.data;
    const lockInfo = inkStageHelper.evaluateQuietSafetyLock({
      data: merged,
      safetyState,
      reducedMotion: merged.reducedMotion,
    });
    if (this.inkStage) this.inkStage.syncSafety(lockInfo);
    const activeW = merged.activeWorkshop || this.data.activeWorkshop;
    const cmpT = ext.parseOptionalTemp(merged.compareTemp);
    const repT = ext.parseOptionalTemp(merged.repairTemp);
    const compareCrisisLocked = Boolean((cmpT !== null && cmpT >= 8) || lockInfo.liveCrisis);
    const repairCrisisLocked = Boolean((repT !== null && repT >= 8) || lockInfo.liveCrisis);
    const pageCrisisPure = Boolean(
      lockInfo.upCrisisLocked
      || (activeW === "compare" && compareCrisisLocked)
      || (activeW === "repair" && repairCrisisLocked),
    );
    return {
      quietSafetyLocked: lockInfo.locked,
      upCrisisLocked: pageCrisisPure,
      compareCrisisLocked,
      repairCrisisLocked,
      quietSafetyReason: lockInfo.reason,
      cftMistWave: visuals.buildRefereeMistWaveState({
        clearedLayers: merged.cftClearedLayers,
        quietSafetyLocked: lockInfo.locked,
      }),
    };
  },

  syncQuietSafetyState(overrideData = null) {
    if (this._disposed) return false;
    const patch = this.buildQuietSafetyPatch(overrideData);
    if (
      patch.quietSafetyLocked !== this.data.quietSafetyLocked
      || patch.upCrisisLocked !== this.data.upCrisisLocked
      || patch.compareCrisisLocked !== this.data.compareCrisisLocked
      || patch.repairCrisisLocked !== this.data.repairCrisisLocked
      || patch.quietSafetyReason !== this.data.quietSafetyReason
    ) {
      this.setData(patch);
    }
    return patch.quietSafetyLocked;
  },

  triggerWorkshopInkFx(kind = "ink-bloom", origin = null) {
    if (this._disposed) return false;
    const lockInfo = inkStageHelper.evaluateQuietSafetyLock({
      data: this.data,
      safetyState,
      reducedMotion: this.data.reducedMotion,
    });
    if (this.inkStage) this.inkStage.syncSafety(lockInfo);
    if (lockInfo.locked) {
      if (!this.data.quietSafetyLocked || lockInfo.upCrisisLocked !== this.data.upCrisisLocked) {
        this.setData({
          quietSafetyLocked: true,
          upCrisisLocked: lockInfo.upCrisisLocked,
          quietSafetyReason: lockInfo.reason,
        });
      }
      return false;
    }
    if (!this.inkStage) {
      this.inkStage = inkStageHelper.createWorkshopInkStage(this, {
        quietSafety: false,
        tension: lockInfo.maxTension,
        reducedMotion: lockInfo.reducedMotion,
      });
    }
    return this.inkStage.trigger(kind, origin);
  },

  dialCrisisHotline(e) {
    const num = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.number) || "").trim();
    if (!num) return;
    if (typeof wx !== "undefined" && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: num, fail: () => toastNone(`请直接拨打官方热线 ${num}`) });
    } else {
      toastNone(`请直接拨打官方热线 ${num}`);
    }
  },

  computePrimarySubmitPatch(nextData) {
    const submitPatch = computePrimarySubmitState(nextData);
    const safetyPatch = this.buildQuietSafetyPatch(nextData);
    return { ...submitPatch, ...safetyPatch };
  },

  onLoad(options = {}) {
    this._disposed = false;
    this._cloudSyncPending = false;
    const gate = pf.getPerfectionismTopicReleaseState();
    if (!gate.allowed) {
      this.setData({
        uiThemeClass: getUiThemeClass(),
        pendingReviewBlocked: true,
        pendingReviewBlockedNotice: gate.blockedNotice || "该专项练习审校中，敬请期待。",
        showPendingPreviewBanner: false,
        pendingPreviewBannerText: "",
      });
      return;
    }

    const editLogId = safeDecode(options.editLogId || "").trim();
    const rawWorkshop = editLogId ? "experiment" : safeDecode(options.workshop || "referee");
    const route = ext.resolveFullWorkshopRoute(rawWorkshop);

    this.refereeSpeaker = createGentleSpeaker();
    this.swapSpeaker = createGentleSpeaker();
    this.sootheSpeaker = createGentleSpeaker();
    const detectedReduced = inkStageHelper.detectReducedMotion();
    this.inkStage = inkStageHelper.createWorkshopInkStage(this, {
      quietSafety: detectedReduced,
      reducedMotion: detectedReduced,
    });
    if (safetyState && typeof safetyState.subscribe === "function") {
      if (this._unsubscribeSafety) this._unsubscribeSafety();
      this._unsubscribeSafety = safetyState.subscribe(() => {
        if (!this._disposed) this.syncQuietSafetyState();
      });
    }

    const workshop = route.workshop;
    const tier = editLogId ? "l1" : engine.normalizeTierKey(safeDecode(options.tier || "l1"));
    const meta = ext.getFullWorkshopMeta(workshop);
    const stageProfile = pf.getChildStageProfile(options.stage ? pf.saveChildStage(options.stage).id : pf.loadChildStage());
    const savedThought = pf.loadLatestThought();
    const mastery = pf.loadWorkshopMastery();
    const ladder = engine.getExperimentLadderByStage(stageProfile.id, "mild");
    const extStagePatch = extHandlers.buildExtensionStagePatch(this.data, stageProfile);

    const basePatch = {
      uiThemeClass: getUiThemeClass(),
      pendingReviewBlocked: false,
      showPendingPreviewBanner: false,
      pendingPreviewBannerText: "",
      activeChildStage: stageProfile.id,
      activeStageProfile: stageProfile,
      activeCapability: "all",
      visibleWorkshops: ext.ALL_WORKSHOPS,
      activeWorkshop: workshop,
      activeTier: tier,
      ruleSubMode: route.ruleSubMode || "guide",
      workshopTitle: meta.title,
      workshopDuration: meta.duration,
      currentGuide: ext.getFullWorkshopGuide(workshop),
      workshopRelatedCards: ext.getFullWorkshopRelatedCards(workshop),
      workshopMastery: mastery,
      currentMasterySummary: engine.formatMasterySummary(mastery, workshop),
      experimentOptions: stageProfile.microExperiments,
      selectedExperimentId: stageProfile.microExperiments[0].id,
      refereeThought: savedThought === "你又没忍住吼他，你根本不是个合格的妈妈。" ? stageProfile.refereeThought : savedThought,
      expLadder: ladder,
      selectedLadderItemId: ladder.items[0] ? ladder.items[0].id : "",
      pinnedSootheId: readPinnedSootheId(),
      reducedMotion: detectedReduced,
      ...extStagePatch,
    };
    Object.assign(basePatch, this.computePrimarySubmitPatch({ ...this.data, ...basePatch }));

    this._session = captureAuthSession();
    this._cloudHydrated = false;
    this._pendingOverrideKeys = [];
    this._phraseLibraryLoaded = false;
    this._diarySnippetsLoaded = false;
    if (isLoggedIn() && typeof pf.migrateGuestPerfectionismState === "function") {
      pf.migrateGuestPerfectionismState("", api);
    }
    basePatch.isGuest = !isLoggedIn();
    this.setData(basePatch, () => {
      if (this._disposed) return;
      this.refreshAllDerivedCollections();
      if (editLogId) this.loadExperimentLogById(editLogId, { scroll: true });
      if (workshop === "pie" && tier === "l1") this.refreshPieView();
      if (workshop === "phrases") {
        this.loadPhraseLibraryData();
        this.loadRecentDiarySnippets();
      }
      this.syncFromCloud();
    });
  },

  onShow() {
    if (this.data.pendingReviewBlocked || this._disposed) return;
    const switched = Boolean(this._session && !isCurrentAuthSession(this._session));
    if (switched) {
      this._session = captureAuthSession();
      this._cloudHydrated = false;
      this._cloudSyncPending = false;
      this._pendingOverrideKeys = [];
      this._diarySnippetsLoaded = false;
      if (this.cloudSyncTimer) { clearTimeout(this.cloudSyncTimer); this.cloudSyncTimer = null; }
      this._feedbackReqId = (this._feedbackReqId || 0) + 1;
      this.setData({ instantFeedbackMode: "", feedbackSecondaryLabel: "", submittingFeedback: false, cloudSyncNote: "" });
    }
    if (isLoggedIn() && typeof pf.migrateGuestPerfectionismState === "function") {
      pf.migrateGuestPerfectionismState("", api);
    }
    this.setData({ uiThemeClass: getUiThemeClass(), isGuest: !isLoggedIn() });
    this.syncQuietSafetyState();
    this.refreshAllDerivedCollections();
    if (this.pieCanvasRect) this.refreshPieCanvasRect();
    if (switched && this.data.activeWorkshop === "phrases") this.loadRecentDiarySnippets();
    if (isLoggedIn()) this.syncFromCloud();
  },

  onHide() {
    if (this.inkStage) this.inkStage.pause();
    this.cleanupInteractionTimers();
    this.flushCloudSyncNow();
  },

  onUnload() {
    this._disposed = true;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    this._phraseLoadId = (this._phraseLoadId || 0) + 1;
    this._diaryLoadId = (this._diaryLoadId || 0) + 1;
    if (this._unsubscribeSafety) {
      this._unsubscribeSafety();
      this._unsubscribeSafety = null;
    }
    if (this.inkStage) {
      this.inkStage.dispose();
      this.inkStage = null;
    }
    this.cleanupInteractionTimers();
    this.flushCloudSyncNow();
  },

  onPageScroll(event) {
    const top = Number(event.scrollTop) || 0;
    if (this.pieCanvasRect) this.pieCanvasRect.top -= top - (this._pieScrollTop || 0);
    this._pieScrollTop = top;
    if (!this.pieCanvasRect || this.pieRectTimer) return;
    this.pieRectTimer = setTimeout(() => { this.pieRectTimer = null; this.refreshPieCanvasRect(); }, 100);
  },

  stopAllAudio() {
    if (this.refereeSpeaker) {
      if (this._disposed) this.refereeSpeaker.stop();
      else this.refereeSpeaker.stop((s) => { if (!this._disposed) this.setData({ refereeSpeaking: s.speaking, refereeSubtitle: s.subtitle }); });
    }
    if (this.swapSpeaker) {
      if (this._disposed) this.swapSpeaker.stop();
      else this.swapSpeaker.stop((s) => { if (!this._disposed) this.setData({ swapSpeaking: s.speaking, swapSubtitle: s.subtitle }); });
    }
    if (this.sootheSpeaker) {
      if (this._disposed) this.sootheSpeaker.stop();
      else this.sootheSpeaker.stop((s) => { if (!this._disposed) this.setData({ sootheSpeaking: s.speaking, sootheSubtitle: s.subtitle, sootheActiveText: "" }); });
    }
  },

  stopActiveCountdown() {
    if (this.activeCountdownTimer) {
      clearInterval(this.activeCountdownTimer);
      this.activeCountdownTimer = null;
    }
    this.activeCountdownKind = "";
    if (this._disposed) return;
    const patch = {};
    if (this.data.breathRunning) { patch.breathRunning = false; patch.breathPhaseKind = ""; }
    if (this.data.groundingRunning) patch.groundingRunning = false;
    if (this.data.compareGroundingRunning) patch.compareGroundingRunning = false;
    if (this.data.compareBreathRunning) { patch.compareBreathRunning = false; patch.compareBreathPhaseKind = ""; }
    if (this.data.repairGroundingRunning) patch.repairGroundingRunning = false;
    if (Object.keys(patch).length) this.setData(patch);
  },

  startManagedCountdown(kind, onTick, initialPatch = null) {
    this.stopActiveCountdown();
    this.stopAllAudio();
    if (!this._disposed && initialPatch && Object.keys(initialPatch).length) this.setData(initialPatch);
    this.activeCountdownKind = kind;
    this.activeCountdownTimer = setInterval(() => {
      if (this._disposed) {
        clearInterval(this.activeCountdownTimer);
        this.activeCountdownTimer = null;
        this.activeCountdownKind = "";
        return;
      }
      if (typeof onTick === "function") onTick();
    }, 1000);
  },

  cleanupInteractionTimers() {
    if (this.pieRectTimer) { clearTimeout(this.pieRectTimer); this.pieRectTimer = null; }
    this.stopActiveCountdown();
    if (this.flipTimer) { clearTimeout(this.flipTimer); this.flipTimer = null; }
    if (this.swapFlipTimer) { clearTimeout(this.swapFlipTimer); this.swapFlipTimer = null; }
    if (this.craftFlipTimer) { clearTimeout(this.craftFlipTimer); this.craftFlipTimer = null; }
    if (this.inhaleTimer) { clearTimeout(this.inhaleTimer); this.inhaleTimer = null; }
    if (this.inkStage) this.inkStage.pause();
    this.stopAllAudio();
    if (!this._disposed) {
      const resetPatch = {};
      if (this.data.swapFlipping) resetPatch.swapFlipping = false;
      if (this.data.flipTransitioning) resetPatch.flipTransitioning = false;
      if (this.data.customCraftFlipping) resetPatch.customCraftFlipping = false;
      if (this.data.customInhaleFlash) resetPatch.customInhaleFlash = false;
      if (this.data.submittingFeedback) resetPatch.submittingFeedback = false;
      if (Object.keys(resetPatch).length) this.setData(resetPatch);
    }
  },

  cleanupTimersAndAudio() {
    this.cleanupInteractionTimers();
  },

  persistDirtyCloudSnapshotSync() {
    if (this.data.pendingReviewBlocked) return;
    try {
      const payload = this.buildCurrentCloudPayload();
      pf.pushPerfectionismCloudState(null, payload);
    } catch (e) {}
  },

  flushCloudSyncNow() {
    const hadTimer = Boolean(this.cloudSyncTimer);
    if (this.cloudSyncTimer) {
      clearTimeout(this.cloudSyncTimer);
      this.cloudSyncTimer = null;
    }
    if (!hadTimer && !this._cloudSyncPending) return;
    this._cloudSyncPending = false;
    const overrideKeys = Array.isArray(this._pendingOverrideKeys) ? this._pendingOverrideKeys.slice() : [];
    this._pendingOverrideKeys = [];
    if (this.data.pendingReviewBlocked) return;
    const payload = this.buildCurrentCloudPayload(overrideKeys);
    const targetApi = isLoggedIn() ? api : null;
    pf.pushPerfectionismCloudState(targetApi, payload, { overrideKeys }).catch(() => null);
  },

  refreshAllDerivedCollections() {
    if (this._disposed) return;
    const rewrites = pf.loadRefereeRewrites();
    const snapshots = pf.loadPieSnapshots();
    const logs = pf.loadPracticeLogs();
    const anchors = pf.loadIfThenAnchors();
    const coolDowns = pf.loadCoolDownNotes();
    const mastery = pf.loadWorkshopMastery();
    const tonight = pf.loadTonightPhrases();
    const customSwaps = pf.loadCustomSwapCards();
    const effective = pf.loadEffectivePhrases();
    const pieComp = engine.buildPieSnapshotComparison(snapshots, this.data.pieCompareBaseIndex, 0);
    const expSummary = engine.summarizeExperimentExpectancyGap(logs);
    const phraseFollowupItems = engine.buildPhraseFollowupItems(tonight, customSwaps, effective);
    const refereeThemesSummary = engine.summarizeRecurringCriticThemes(rewrites);
    const soothingLibrary = engine.buildPersonalSoothingLibrary(coolDowns, this.data.pinnedSootheId);
    const nextSootheIdx = soothingLibrary.length
      ? Math.max(0, Math.min(soothingLibrary.length - 1, Number(this.data.sootheDeckIndex) || 0))
      : 0;
    const nextFollowupIdx = phraseFollowupItems.length
      ? Math.max(0, Math.min(phraseFollowupItems.length - 1, Number(this.data.followupDeckIndex) || 0))
      : 0;
    const activeCriticPreview = (refereeThemesSummary.themes || []).find((t) => t.key === this.data.activeCriticThemeKey)
      || (this.data.activeCriticThemeKey ? null : null);
    const extDerived = extHandlers.buildExtensionDerivedPatch(this.data);
    const w = this.data.activeWorkshop;
    const prevNotes = pf.loadPreventionNotes();
    const l3Counts = {
      referee: rewrites.length,
      pie: snapshots.length,
      experiment: expSummary.completedCount,
      up: coolDowns.length,
      phrases: effective.length + phraseFollowupItems.length,
      rule: pf.loadRuleRewrites().length,
      bedtime: pf.loadBedtimeClosures().length,
      compare: prevNotes.filter((i) => i && i.kind === "comparison").length,
      handoff: prevNotes.filter((i) => i && i.kind === "handoff").length,
      repair: pf.loadRepairRecords().length,
    };

    this.setData({
      workshopMastery: mastery,
      currentMasterySummary: engine.formatMasterySummary(mastery, w),
      currentL3Empty: !(l3Counts[w] > 0),
      recentRefereeRewrites: ws.formatRecentRefereeRewrites(rewrites, 8),
      refereeThemesSummary,
      refereeNoiseGauge: visuals.buildRefereeNoiseGauge(refereeThemesSummary),
      activeCriticThemePreview: activeCriticPreview,
      pieSnapshots: snapshots,
      pieComparison: pieComp,
      pieComparisonBars: visuals.buildPieComparisonBarData(pieComp),
      pieLooseningArc: visuals.buildPieLooseningArc(pieComp, this.data.pieCurtainPct),
      pieBudgetAnchors: anchors.filter((a) => a && a.source === "pie_l2_budget").slice(0, 6),
      upBrakeAnchors: anchors.filter((a) => a && a.source === "up_l2_brake").slice(0, 6),
      recentExperimentLogs: loadRecentEvidenceLogs(5),
      expGapSummary: expSummary,
      expAvgBars: visuals.buildExperimentGapBarData({
        expectedSeverity: expSummary.avgExpectedSeverity || 0,
        actualSeverity: expSummary.avgActualSeverity || 0,
        expectedDistress: expSummary.avgExpectedDistress || 0,
        actualDistress: expSummary.avgActualDistress || 0,
        afterRecorded: expSummary.completedCount > 0,
      }),
      soothingLibrary,
      sootheDeckIndex: nextSootheIdx,
      currentSootheCard: soothingLibrary[nextSootheIdx] || null,
      tonightPhrases: tonight,
      customSwapCards: customSwaps,
      effectivePhrases: effective,
      phraseFollowupItems,
      followupDeckIndex: nextFollowupIdx,
      currentFollowupCard: phraseFollowupItems[nextFollowupIdx] || null,
      ...extDerived,
    }, () => {
      if (!this._disposed) this.refreshPhraseDeckState(false);
    });
  },

  /* ---------- 云同步 ---------- */
  buildCurrentCloudPayload(overrideKeys = []) {
    const d = this.data;
    const logs = pf.loadPracticeLogs().slice(0, 12);
    const coolDownNotes = pf.loadCoolDownNotes();
    const overrides = new Set(Array.isArray(overrideKeys) ? overrideKeys : []);
    const customSwaps = pf.loadCustomSwapCards();
    const ruleRewrites = pf.loadRuleRewrites();
    const payload = pf.buildCloudStatePayload({
      slices: d.nowSlices,
      desiredSlices: d.easeSlices,
      easeEdited: d.easeEdited,
      pieSnapshots: pf.loadPieSnapshots(),
      refereeRewrites: pf.loadRefereeRewrites(),
      coolDownNotes,
      ruleRewrites,
      bedtimeClosures: pf.loadBedtimeClosures(),
      preventionNotes: pf.loadPreventionNotes(),
      customSwaps,
      includeEmptyCustomSwaps: overrides.has("custom_swaps"),
      tonightPhrases: pf.loadTonightPhrases(),
      workshopMastery: pf.loadWorkshopMastery(),
      ifThenAnchors: pf.loadIfThenAnchors(),
      effectivePhrases: pf.loadEffectivePhrases(),
      refereeVolume: d.refereeVolume,
      expectedSeverity: d.expectedSeverity,
      expectedDistress: d.expectedDistress,
      afterRecorded: d.afterRecorded,
      actualSeverity: d.actualSeverity,
      actualDistress: d.actualDistress,
      coolingTemp: d.activeWorkshop === "up" || coolDownNotes.length ? d.upTemp : undefined,
      imperfectionList: logs.map((i) => ({ ...(i.kind === "experiment" ? i : {}), title: i.title || "", body: i.body || "", date: i.dateLabel || "" })),
      repairRecords: pf.loadRepairRecords(),
    });
    if (overrides.has("custom_swaps")) payload.custom_swaps = customSwaps;
    if (overrides.has("rule_rewrites")) payload.rule_rewrites = ruleRewrites;
    return payload;
  },

  async syncFromCloud() {
    if (!isLoggedIn() || this._cloudPulling || this._disposed) return;
    const session = captureAuthSession();
    this._cloudPulling = true;
    try {
      const res = await pf.pullPerfectionismCloudState(api);
      if (this._disposed || !isCurrentAuthSession(session) || !res || !res.state) return;
      this._cloudHydrated = true;
      const r = res.state;
      const patch = { cloudSyncNote: res.synced ? "已与云端同步" : "暂存本机，联网后自动同步" };
      const nowS = hydrateWeights(r.value_weights, "cloud");
      if (nowS) {
        patch.nowSlices = nowS;
        if (!this.data.easeEdited) { patch.easeSlices = cloneSlices(nowS); patch.easePreviewSlices = cloneSlices(nowS); }
      }
      const easeS = hydrateWeights(r.desired_value_weights, "cloud-ease");
      if (easeS) { patch.easeSlices = easeS; patch.easePreviewSlices = easeS; patch.easeEdited = true; }
      if (Array.isArray(r.pie_snapshots) && r.pie_snapshots.length) pf.replacePieSnapshots([...pf.loadPieSnapshots(), ...r.pie_snapshots]);
      if (Array.isArray(r.referee_rewrites) && r.referee_rewrites.length) pf.replaceRefereeRewrites([...pf.loadRefereeRewrites(), ...r.referee_rewrites]);
      if (Array.isArray(r.cool_down_notes) && r.cool_down_notes.length) pf.replaceCoolDownNotes([...pf.loadCoolDownNotes(), ...r.cool_down_notes]);
      if (Array.isArray(r.rule_rewrites) && r.rule_rewrites.length) pf.replaceRuleRewrites([...pf.loadRuleRewrites(), ...r.rule_rewrites]);
      if (Array.isArray(r.bedtime_closures) && r.bedtime_closures.length) pf.replaceBedtimeClosures([...pf.loadBedtimeClosures(), ...r.bedtime_closures]);
      if (Array.isArray(r.prevention_notes) && r.prevention_notes.length) pf.replacePreventionNotes([...pf.loadPreventionNotes(), ...r.prevention_notes]);
      if (Array.isArray(r.repair_records) && r.repair_records.length) pf.replaceRepairRecords([...pf.loadRepairRecords(), ...r.repair_records]);
      if (Array.isArray(r.custom_swaps) && r.custom_swaps.length) pf.replaceCustomSwapCards([...pf.loadCustomSwapCards(), ...r.custom_swaps]);
      if (Array.isArray(r.tonight_phrases) && r.tonight_phrases.length) pf.replaceTonightPhrases([...pf.loadTonightPhrases(), ...r.tonight_phrases]);
      if (Array.isArray(r.if_then_anchors) && r.if_then_anchors.length) pf.replaceIfThenAnchors([...pf.loadIfThenAnchors(), ...r.if_then_anchors]);
      if (Array.isArray(r.effective_phrases) && r.effective_phrases.length) pf.replaceEffectivePhrases([...pf.loadEffectivePhrases(), ...r.effective_phrases]);
      if (r.workshop_mastery && typeof r.workshop_mastery === "object") {
        pf.replaceWorkshopMastery(pf.mergeWorkshopMastery(r.workshop_mastery, pf.loadWorkshopMastery()));
      }
      if (r.judge_scales && typeof r.judge_scales.volume === "number") {
        const vol = Math.max(0, Math.min(10, Math.round(r.judge_scales.volume)));
        patch.refereeVolume = vol;
        patch.refereeDialDeg = ws.refereeVolumeToDeg(vol);
        patch.refereeKindReply = ws.resolveRefereeReplyAfterVolumeChange({ volume: vol, currentReply: this.data.refereeKindReply, userEdited: this.data.userEditedRefereeReply });
      }
      this.setData(patch, () => {
        if (this._disposed) return;
        this.refreshAllDerivedCollections();
        if (this.data.activeWorkshop === "pie" && this.data.activeTier === "l1") this.refreshPieView();
      });
    } catch (e) {
      if (!this._disposed && isCurrentAuthSession(session)) this.setData({ cloudSyncNote: "暂存本机，稍后自动同步" });
    } finally {
      this._cloudPulling = false;
    }
  },

  scheduleCloudSync(overrideKeys = []) {
    if (this._disposed || this.data.pendingReviewBlocked) return;
    if (Array.isArray(overrideKeys) && overrideKeys.length) {
      this._pendingOverrideKeys = [...new Set([...(this._pendingOverrideKeys || []), ...overrideKeys])];
    }
    this._cloudSyncPending = true;
    if (this.cloudSyncTimer) clearTimeout(this.cloudSyncTimer);
    this.cloudSyncTimer = setTimeout(async () => {
      this.cloudSyncTimer = null;
      this._cloudSyncPending = false;
      const overrides = Array.isArray(this._pendingOverrideKeys) ? this._pendingOverrideKeys.slice() : [];
      this._pendingOverrideKeys = [];
      if (this._disposed) return;
      const session = captureAuthSession();
      const payload = this.buildCurrentCloudPayload(overrides);
      try {
        if (!isLoggedIn()) {
          await pf.pushPerfectionismCloudState(null, payload, { overrideKeys: overrides });
          if (!this._disposed && isCurrentAuthSession(session)) this.setData({ cloudSyncNote: "已暂存本机，登录后自动同步云端" });
          return;
        }
        const res = await pf.pushPerfectionismCloudState(api, payload, { overrideKeys: overrides });
        if (!this._disposed && isCurrentAuthSession(session)) {
          this.setData({ cloudSyncNote: res && res.synced ? "已同步至云端" : "暂存本机，联网后自动同步" });
        }
      } catch (e) {
        if (!this._disposed && isCurrentAuthSession(session)) this.setData({ cloudSyncNote: "暂存本机，联网后自动同步" });
      }
    }, 600);
  },

  recordMastery(workshopKey, tierKey) {
    const bumped = engine.bumpWorkshopMastery(pf.loadWorkshopMastery(), workshopKey, tierKey);
    const saved = pf.saveWorkshopMastery(bumped.masteryMap);
    this.setData({
      workshopMastery: saved,
      currentMasterySummary: engine.formatMasterySummary(saved, this.data.activeWorkshop),
    });
    return saved;
  },

  trackWorkshopStep(workshopKey, tierKey) {
    if (typeof api.trackProductEvent === "function") {
      api.trackProductEvent("workshop_step_completed", { workshop_key: workshopKey, tier: tierKey }).catch(() => {});
    }
  },

  /* ---------- 顶栏导航、三阶切换、学段抽屉 ---------- */
  noop() {},
  goDiary() { navigateSafe("/pages/diary-form/index"); },
  goReviewPage() { navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=review"); },
  goPatternMap() { navigateSafe("/pages/weekly-report/index?tab=pattern"); },
  goPersonalPlan() { navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=rhythm"); },
  goLoginToSync() {
    const redirect = `/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(this.data.activeWorkshop)}&tier=${encodeURIComponent(this.data.activeTier)}`;
    navigateSafe(`/subpackages/tools/pages/login/index?redirect=${encodeURIComponent(redirect)}`);
  },
  goCurrentWorkshopL1() {
    this.switchTier({ currentTarget: { dataset: { tier: "l1" } } });
    if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
      wx.pageScrollTo({ scrollTop: 0, duration: 220, fail: () => {} });
    }
  },
  onFeedbackSecondaryAction() {
    const nextTier = this.data.activeTier === "l1" ? "l2" : (this.data.activeTier === "l2" ? "l3" : "");
    if (!nextTier) return;
    this.switchTier({ currentTarget: { dataset: { tier: nextTier } } });
    if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
      wx.pageScrollTo({ scrollTop: 0, duration: 220, fail: () => {} });
    }
  },
  openStageDrawer() { this.setData({ stageDrawerOpen: true }); },
  closeStageDrawer() { this.setData({ stageDrawerOpen: false }); },
  toggleGuideStrip() { this.setData({ guideStripExpanded: !this.data.guideStripExpanded }); },
  openRelatedPpCard(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    if (ds.id) navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(ds.id)}&card_title=${encodeURIComponent(ds.title || "")}`);
  },
  openBridgeWorkshop(e) {
    const url = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.url) || "");
    if (url) navigateSafe(url);
  },

  selectChildStage(e) {
    const stageId = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.stage) || "all";
    const profile = pf.saveChildStage(stageId);
    const ladder = engine.getExperimentLadderByStage(profile.id, this.data.expLadderBand);
    const patch = {
      activeChildStage: profile.id,
      activeStageProfile: profile,
      experimentOptions: profile.microExperiments,
      selectedExperimentId: profile.microExperiments[0].id,
      expLadder: ladder,
      selectedLadderItemId: ladder.items[0] ? ladder.items[0].id : "",
      ...extHandlers.buildExtensionStagePatch(this.data, profile),
    };
    if (!this.data.userEditedRefereeThought) patch.refereeThought = profile.refereeThought;
    if (!this.data.userEditedFriendComfort) patch.friendComfortText = profile.friendComfort;
    this.setData(patch);
  },

  switchWorkshop(e) {
    const rawW = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.workshop;
    const route = ext.resolveFullWorkshopRoute(rawW);
    const nextW = route.workshop;
    if (nextW === this.data.activeWorkshop) return;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    if (this._cloudSyncPending) this.persistDirtyCloudSnapshotSync();
    this.cleanupInteractionTimers();
    if (this.data.activeWorkshop === "pie") { this.pieCanvasNode = null; this.pieCanvasCtx = null; this.pieCanvasRect = null; }
    const meta = ext.getFullWorkshopMeta(nextW);
    const inCurrentFilter = (this.data.visibleWorkshops || []).some((item) => item.key === nextW);
    const patch = {
      activeWorkshop: nextW,
      ...(inCurrentFilter ? {} : { activeCapability: "all", visibleWorkshops: ext.ALL_WORKSHOPS }),
      workshopTitle: meta.title,
      workshopDuration: meta.duration,
      currentGuide: ext.getFullWorkshopGuide(nextW),
      workshopRelatedCards: ext.getFullWorkshopRelatedCards(nextW),
      currentMasterySummary: engine.formatMasterySummary(pf.loadWorkshopMastery(), nextW),
      guideStripExpanded: false,
      submittingFeedback: false,
      swapFlipping: false,
      flipTransitioning: false,
      instantFeedbackMode: "",
      qualityCheck: {},
      instantFeedback: {},
    };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch, () => {
      if (this._disposed) return;
      this.refreshAllDerivedCollections();
      if (nextW === "pie" && this.data.activeTier === "l1") this.refreshPieView();
      if (nextW === "pie" && this.data.activeTier === "l2") this.syncPieBudgetCandidates();
      if (nextW === "phrases") {
        this.refreshPhraseDeckState(false);
        if (!this._phraseLibraryLoaded) this.loadPhraseLibraryData();
        if (!this._diarySnippetsLoaded) this.loadRecentDiarySnippets();
      }
    });
  },

  switchTier(e) {
    const nextTier = engine.normalizeTierKey(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.tier);
    if (nextTier === this.data.activeTier) return;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    if (this._cloudSyncPending) this.persistDirtyCloudSnapshotSync();
    this.cleanupInteractionTimers();
    if (this.data.activeWorkshop === "pie" && this.data.activeTier === "l1") {
      this.pieCanvasNode = null; this.pieCanvasCtx = null; this.pieCanvasRect = null;
    }
    const patch = {
      activeTier: nextTier,
      submittingFeedback: false,
      swapFlipping: false,
      flipTransitioning: false,
      instantFeedbackMode: "",
      feedbackSecondaryLabel: "",
      qualityCheck: {},
      instantFeedback: {},
    };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch, () => {
      if (this._disposed) return;
      if (this.data.activeWorkshop === "pie" && nextTier === "l1") this.refreshPieView();
      if (this.data.activeWorkshop === "pie" && nextTier === "l2") this.syncPieBudgetCandidates();
      if (nextTier === "l2" || nextTier === "l3") this.refreshAllDerivedCollections();
      if (this.data.activeWorkshop === "phrases" && nextTier === "l2" && !this._diarySnippetsLoaded) this.loadRecentDiarySnippets();
    });
  },

  /* ---------- 工坊 1：内在裁判调音台 ---------- */
  pickRefereePreset(e) {
    const quote = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.quote) || "").trim();
    if (quote) this.setData({ refereeThought: quote, userEditedRefereeThought: true, editingThought: false });
  },
  applyStageThoughtExample() {
    const p = this.data.activeStageProfile || pf.getChildStageProfile(this.data.activeChildStage);
    this.setData({ refereeThought: p.refereeThought, userEditedRefereeThought: false, editingThought: false });
  },
  toggleThoughtEditor() {
    if (this.data.editingThought) pf.saveLatestThought(this.data.refereeThought);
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
    this.stopActiveCountdown();
    this.stopAllAudio();
    const text = this.data.thoughtExternalized
      ? `听见屋角收音机在重复：${this.data.refereeThought}。现在把音量慢慢拧低。${this.data.refereeKindReply}`
      : `${this.data.refereeThought}。${this.data.refereeKindReply}`;
    this.refereeSpeaker.play({
      audioUrl: "", text,
      onStateChange: (s) => { if (!this._disposed) this.setData({ refereeSpeaking: Boolean(s.speaking), refereeSubtitle: s.subtitle || "" }); },
    });
  },
  onRefereeThoughtInput(e) { this.setData({ refereeThought: e.detail.value, userEditedRefereeThought: true }); },
  pickRefereeKindReply(e) {
    const text = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim();
    if (text) this.setData({ refereeKindReply: text, userEditedRefereeReply: true });
  },
  onRefereeKindReplyInput(e) { const v = e.detail.value; this.setData({ refereeKindReply: v, userEditedRefereeReply: Boolean(String(v || "").trim()) }); },
  resetRefereeKindReply() { this.setData({ userEditedRefereeReply: false, refereeKindReply: ws.buildRefereeReply(this.data.refereeVolume) }); },
  applyRefereeVolume(vol, externalize = false) {
    const clamped = Math.max(0, Math.min(10, Math.round(Number(vol) || 0)));
    const patch = {
      refereeVolume: clamped,
      refereeDialDeg: ws.refereeVolumeToDeg(clamped),
      refereeKindReply: ws.resolveRefereeReplyAfterVolumeChange({ volume: clamped, currentReply: this.data.refereeKindReply, userEdited: this.data.userEditedRefereeReply }),
    };
    if (externalize) patch.thoughtExternalized = true;
    this.setData(patch);
    this.scheduleCloudSync();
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
  updateCftSynthesis(patch, clearedLayerKey = "", emitFx = false) {
    const next = {
      worry: patch.cftWorryText !== undefined ? patch.cftWorryText : this.data.cftWorryText,
      thanks: patch.cftThankText !== undefined ? patch.cftThankText : this.data.cftThankText,
      decision: patch.cftDecisionText !== undefined ? patch.cftDecisionText : this.data.cftDecisionText,
    };
    const prevCleared = this.data.cftClearedLayers || {};
    const nextCleared = { ...prevCleared };
    let newlyCleared = false;
    if (clearedLayerKey) {
      if (!prevCleared[clearedLayerKey]) newlyCleared = true;
      nextCleared[clearedLayerKey] = true;
    }
    const nextWave = visuals.buildRefereeMistWaveState({
      clearedLayers: nextCleared,
      quietSafetyLocked: this.computeQuietSafetyLocked(),
    });
    this.setData({
      ...patch,
      cftClearedLayers: nextCleared,
      cftMistWave: nextWave,
      cftSynthesizedReply: engine.buildCftProtectiveResponse(next),
    });
    if (emitFx || newlyCleared) {
      vibrateLight();
      this.triggerWorkshopInkFx("mist-clear", { x: 0.5, y: 0.3 });
    }
  },
  clearCftMistLayer(e) {
    const layer = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.layer) || "");
    if (!layer) return;
    this.updateCftSynthesis({}, layer, true);
  },
  pickCftWorry(e) { this.updateCftSynthesis({ cftWorryText: String(e.currentTarget.dataset.text || "") }, "worry", true); },
  onCftWorryInput(e) {
    const val = e.detail.value;
    this.updateCftSynthesis({ cftWorryText: val }, String(val || "").trim() ? "worry" : "", false);
  },
  pickCftThank(e) { this.updateCftSynthesis({ cftThankText: String(e.currentTarget.dataset.text || "") }, "thanks", true); },
  onCftThankInput(e) {
    const val = e.detail.value;
    this.updateCftSynthesis({ cftThankText: val }, String(val || "").trim() ? "thanks" : "", false);
  },
  pickCftDecision(e) { this.updateCftSynthesis({ cftDecisionText: String(e.currentTarget.dataset.text || "") }, "decision", true); },
  onCftDecisionInput(e) {
    const val = e.detail.value;
    this.updateCftSynthesis({ cftDecisionText: val }, String(val || "").trim() ? "decision" : "", false);
  },
  applyCftReplyToL1() {
    if (!this.data.cftSynthesizedReply) return;
    this.setData({ refereeKindReply: this.data.cftSynthesizedReply, userEditedRefereeReply: true });
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.36 });
    toastNone("已带入调音台温和回应");
  },
  fadeCriticThemeCard(e) {
    const key = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) || "");
    if (!key) return;
    const prevMap = this.data.fadedCriticThemesMap || {};
    const willFade = !prevMap[key];
    const nextMap = { ...prevMap, [key]: willFade };
    const themes = (this.data.refereeThemesSummary && this.data.refereeThemesSummary.themes) || [];
    const matched = themes.find((item) => item.key === key) || null;
    this.setData({
      fadedCriticThemesMap: nextMap,
      activeCriticThemeKey: willFade ? key : (this.data.activeCriticThemeKey === key ? "" : this.data.activeCriticThemeKey),
      activeCriticThemePreview: willFade ? matched : (this.data.activeCriticThemeKey === key ? null : this.data.activeCriticThemePreview),
    });
    vibrateLight();
    if (willFade) this.triggerWorkshopInkFx("mist-clear", { x: 0.5, y: 0.4 });
  },

  /* ---------- 工坊 2：自我价值饼图 ---------- */
  switchPieMode(e) {
    const mode = e.currentTarget.dataset.mode === "ease" ? "ease" : "now";
    if (mode === this.data.pieMode) return;
    const patch = { pieMode: mode, mergeMode: false, mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" };
    if (mode === "ease" && !this.data.easeEdited) patch.easeSlices = cloneSlices(pf.normalizePieSlices(this.data.nowSlices));
    this.setData(patch, () => this.refreshPieView());
  },
  applyPieTemplate(e) {
    const id = e.currentTarget.dataset.id;
    const tpl = engine.PIE_BASELINE_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    this.applyPieSliceMutation(pf.normalizePieSlices(cloneSlices(tpl.slices)), { pulledSliceId: tpl.slices[0].id });
  },
  refreshPieView() {
    const d = this.data;
    const nowBal = pf.describePieBalance(d.nowSlices, d.pieMode === "now" ? d.pulledSliceId : "");
    const easeBal = pf.describePieBalance(d.easeEdited || d.pieMode === "ease" ? d.easeSlices : nowBal.normalized, d.pieMode === "ease" ? d.pulledSliceId : "");
    const activeBal = d.pieMode === "ease" ? easeBal : nowBal;
    const pulledId = activeBal.normalized.some((i) => i.id === d.pulledSliceId) ? d.pulledSliceId : "";
    const obs = engine.describePieTierObservation(activeBal.normalized, pulledId);
    this.pieGeoms = visuals.computePieAngles(activeBal.normalized);
    this.setData({
      activeSlices: activeBal.normalized,
      easePreviewSlices: easeBal.normalized,
      pieDeltaRows: ws.computePieDeltaRows(nowBal.normalized, easeBal.normalized, d.easeEdited),
      pulledSliceId: pulledId,
      pieObservationText: obs.text,
      pieNowSummary: nowBal.compactSummary,
      pieEaseSummary: d.easeEdited || d.pieMode === "ease" ? easeBal.compactSummary : "切换后将从当前分配开始微调",
    }, () => this.ensurePieCanvas2D(() => this.drawPieCanvas()));
  },
  applyPieSliceMutation(nextSlices, extraPatch = {}, toastTitle = "") {
    const isEase = this.data.pieMode === "ease";
    const patch = { [isEase ? "easeSlices" : "nowSlices"]: nextSlices, ...extraPatch, ...(isEase ? { easeEdited: true } : {}) };
    this.setData(patch, () => {
      this.refreshPieView();
      this.syncPieBudgetCandidates();
      this.scheduleCloudSync();
      if (toastTitle) toastNone(toastTitle);
    });
  },
  refreshPieCanvasRect() {
    if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") return;
    const scrollTop = this._pieScrollTop || 0;
    wx.createSelectorQuery().in(this).select("#valuePieCanvas").boundingClientRect().exec((res) => {
      const r = res && res[0];
      if (!r || this._disposed) return;
      this.pieCanvasRect = { left: r.left, top: r.top - ((this._pieScrollTop || 0) - scrollTop), width: r.width, height: r.height };
    });
  },
  ensurePieCanvas2D(cb) {
    if (this._disposed || this.data.activeWorkshop !== "pie" || this.data.activeTier !== "l1") return;
    if (this.pieCanvasNode && this.pieCanvasCtx && this.pieCanvasRect) { if (typeof cb === "function") cb(); return; }
    if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#valuePieCanvas").fields({ node: true, size: true, rect: true }).exec((res) => {
      const entry = res && res[0];
      if (this._disposed || this.data.activeWorkshop !== "pie" || !entry || !entry.node) return;
      const w = Math.max(120, Math.round(entry.width || visuals.PIE_CANVAS_SIZE));
      const h = Math.max(120, Math.round(entry.height || visuals.PIE_CANVAS_SIZE));
      const dpr = getDpr();
      entry.node.width = Math.round(w * dpr);
      entry.node.height = Math.round(h * dpr);
      const ctx = entry.node.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.pieCanvasNode = entry.node;
      this.pieCanvasCtx = ctx;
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
    const size = Math.min(this.pieCanvasSize.width || visuals.PIE_CANVAS_SIZE, this.pieCanvasSize.height || visuals.PIE_CANVAS_SIZE);
    const center = size / 2;
    const radius = Math.round(size * (visuals.PIE_RADIUS / visuals.PIE_CANVAS_SIZE));
    const bHit = pf.hitTestPieBoundary(slices, pt.x, pt.y, center, radius, 0.28);
    if (bHit) {
      this.pieDrag = { mode: "boundary", boundaryIndex: bHit.boundaryIndex, center, radius, moved: false };
      this.drawPieCanvas("", null, bHit.boundaryIndex);
      return;
    }
    if (!this.pieGeoms.length) return;
    const scale = visuals.PIE_CANVAS_SIZE / size;
    const hit = visuals.hitTestPieSlice(this.pieGeoms, pt.x * scale, pt.y * scale);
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
      this.pieDrag.moved = true;
      this.pieGeoms = visuals.computePieAngles(next);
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
    if (drag.mode === "boundary") { this.refreshPieView(); this.syncPieBudgetCandidates(); this.scheduleCloudSync(); return; }
    const nextPulled = !drag.moved ? (this.data.pulledSliceId === drag.sliceId ? "" : drag.sliceId) : (drag.currentOffset >= 8 ? drag.sliceId : "");
    this.setData({ pulledSliceId: nextPulled }, () => this.refreshPieView());
  },
  drawPieCanvas(dragSliceId = "", dragOffset = null, activeBoundaryIdx = -1) {
    visuals.drawInteractivePieCanvas(this.pieCanvasCtx, {
      width: this.pieCanvasSize.width || visuals.PIE_CANVAS_SIZE,
      height: this.pieCanvasSize.height || visuals.PIE_CANVAS_SIZE,
      slices: this.data.activeSlices || [],
      pulledSliceId: this.data.pulledSliceId,
      dragSliceId,
      dragOffset,
      activeBoundaryIdx,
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
        await visuals.savePiePosterToAlbum({
          canvas: entry.node,
          modeLabel: this.data.pieMode === "ease" ? "想松动一点" : "现在的分配",
          nowSlices: this.data.nowSlices,
          easeSlices: this.data.easePreviewSlices,
          easeEdited: this.data.easeEdited,
          note: this.data.pieNote,
          deltaRows: this.data.pieDeltaRows,
          page: this,
        });
      } finally { if (!this._disposed) this.setData({ exportingPiePoster: false }); }
    });
  },
  togglePieEditor(e) {
    const tab = e.currentTarget.dataset.tab === "merge" ? "merge" : "split";
    const closing = this.data.pieEditorOpen && this.data.pieEditorTab === tab;
    this.setData({ pieEditorOpen: !closing, pieEditorTab: tab, mergeMode: !closing && tab === "merge", mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" });
  },
  closePieEditor() { this.setData({ pieEditorOpen: false, mergeMode: false, mergeSelectedIds: [], mergeSelectedMap: {}, mergeCustomLabel: "" }); },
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
  onPieNoteInput(e) { this.setData({ pieNote: e.detail.value }); },
  syncPieBudgetCandidates() {
    const candidates = engine.extractNonParentingCandidates(this.data.nowSlices, this.data.easeSlices, this.data.easeEdited);
    const keep = candidates.some((c) => c.label === this.data.pieBudgetRole);
    const role = keep ? this.data.pieBudgetRole : candidates[0].label;
    const suggestions = engine.getMicroBudgetSuggestionsForRole(role);
    this.setData({
      pieBudgetCandidates: candidates,
      pieBudgetRole: role,
      pieBudgetSuggestions: suggestions,
      pieBudgetActivity: keep && this.data.pieBudgetActivity ? this.data.pieBudgetActivity : suggestions[0],
    });
  },
  selectPieBudgetRole(e) {
    const role = String(e.currentTarget.dataset.role || "").trim();
    if (!role) return;
    vibrateLight();
    const suggestions = engine.getMicroBudgetSuggestionsForRole(role);
    this.setData({ pieBudgetRole: role, pieBudgetSuggestions: suggestions, pieBudgetActivity: suggestions[0] });
    this.triggerWorkshopInkFx("ink-bloom", { x: 0.48, y: 0.3 });
  },
  pickPieBudgetActivity(e) {
    vibrateLight();
    this.setData({ pieBudgetActivity: String(e.currentTarget.dataset.text || "") });
  },
  onPieBudgetActivityInput(e) { this.setData({ pieBudgetActivity: e.detail.value }); },
  selectPieBudgetDay(e) {
    const day = String(e.currentTarget.dataset.day || "").trim();
    if (!day) return;
    vibrateLight();
    this.setData({ pieBudgetDay: day, pieSealStamped: true });
    this.triggerWorkshopInkFx("warm-seal", { x: 0.5, y: 0.42 });
  },
  togglePieBudgetSyncAnchor() { this.setData({ pieBudgetSyncAnchor: !this.data.pieBudgetSyncAnchor }); },
  selectPieCompareBase(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const comp = engine.buildPieSnapshotComparison(this.data.pieSnapshots, idx, 0);
    this.setData({
      pieCompareBaseIndex: comp.baseIndex,
      pieComparison: comp,
      pieComparisonBars: visuals.buildPieComparisonBarData(comp),
      pieLooseningArc: visuals.buildPieLooseningArc(comp, this.data.pieCurtainPct),
    });
  },
  updatePieCurtain(rawPct) {
    const val = Math.max(0, Math.min(100, Math.round(Number(rawPct) || 0)));
    this.setData({
      pieCurtainPct: val,
      pieLooseningArc: visuals.buildPieLooseningArc(this.data.pieComparison, val),
    });
  },
  onPieCurtainChanging(e) { this.updatePieCurtain(e && e.detail && e.detail.value); },
  onPieCurtainChange(e) {
    vibrateLight();
    this.updatePieCurtain(e && e.detail && e.detail.value);
  },
  setPieCurtainPreset(e) {
    vibrateLight();
    this.updatePieCurtain(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.value);
    this.triggerWorkshopInkFx("ink-bloom", { x: 0.5, y: 0.36 });
  },

  /* ---------- 工坊 3：微瑕小实验 ---------- */
  refreshExpGapBars(patch = {}) {
    const d = { ...this.data, ...patch };
    const next = {
      ...patch,
      expGapBars: visuals.buildExperimentGapBarData({
        expectedSeverity: d.expectedSeverity,
        actualSeverity: d.actualSeverity,
        expectedDistress: d.expectedDistress,
        actualDistress: d.actualDistress,
        afterRecorded: d.afterRecorded,
      }),
    };
    Object.assign(next, this.computePrimarySubmitPatch({ ...d, ...next }));
    this.setData(next);
  },
  selectSafeExperiment(e) {
    const id = e.currentTarget.dataset.id || "";
    if (id === this.data.selectedSafeExpId) return;
    const opts = this.data.safeExperimentOptions || engine.W13_SAFE_EXPERIMENTS;
    const matched = opts.find((i) => i.id === id);
    if (!matched && id !== pf.CUSTOM_SAFE_EXPERIMENT_ID) return;
    this.refreshExpGapBars({
      selectedSafeExpId: id,
      worryText: matched ? matched.worry : "",
      editingExperimentLogId: "",
      afterRecorded: false,
      afterWorrySet: false,
      actualSeverity: 0,
      actualDistress: 0,
      afterWorryScore: 0,
      actualText: "",
      instantFeedbackMode: "",
    });
  },
  onCustomSafeExpLabelInput(e) { this.setData({ customSafeExpLabel: e.detail.value, instantFeedbackMode: "" }); },
  onExpectedSeverityChange(e) { const v = Number(e.detail.value); this.refreshExpGapBars({ expectedSeverity: v, worryScore: v }); },
  onExpectedDistressChange(e) { this.refreshExpGapBars({ expectedDistress: Number(e.detail.value) }); },
  markActualZero() { vibrateLight(); this.refreshExpGapBars({ actualSeverity: 0, actualDistress: 0, afterWorryScore: 0, afterRecorded: true, afterWorrySet: true }); },
  onActualSeverityChange(e) { const v = Number(e.detail.value); this.refreshExpGapBars({ actualSeverity: v, afterWorryScore: v, afterRecorded: true, afterWorrySet: true }); },
  onActualDistressChange(e) { this.refreshExpGapBars({ actualDistress: Number(e.detail.value), afterRecorded: true, afterWorrySet: true }); },
  onWorryTextInput(e) { this.setData({ worryText: e.detail.value }); },
  onActualTextInput(e) { this.refreshExpGapBars({ actualText: e.detail.value }); },
  loadExperimentLogById(logId, { scroll = false } = {}) {
    if (!logId) return false;
    const raw = pf.filterExperimentLogs(pf.loadPracticeLogs(), 20).find((i) => i.id === logId);
    if (!raw) return false;
    const rec = ws.normalizeExperimentEntry(raw);
    const matchedPreset = (this.data.safeExperimentOptions || []).some((o) => o.id === rec.experimentId);
    const isCustom = rec.isCustomExperiment || !matchedPreset;
    this.refreshExpGapBars({
      activeWorkshop: "experiment",
      activeTier: "l1",
      editingExperimentLogId: rec.id,
      selectedSafeExpId: isCustom ? pf.CUSTOM_SAFE_EXPERIMENT_ID : rec.experimentId,
      customSafeExpLabel: isCustom ? rec.title : "",
      expectedSeverity: rec.expectedSeverity,
      expectedDistress: rec.expectedDistress,
      worryScore: rec.worryScore,
      worryText: rec.worryText || "",
      afterRecorded: rec.afterRecorded,
      afterWorrySet: rec.afterWorrySet,
      actualSeverity: rec.actualSeverity,
      actualDistress: rec.actualDistress,
      afterWorryScore: rec.afterWorryScore,
      actualText: rec.actualText || "",
      instantFeedbackMode: "",
    });
    if (scroll && typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
      wx.pageScrollTo({ selector: "#safe-experiment-form", duration: 0 });
    }
    return true;
  },
  editExperimentLogActual(e) {
    if (!this.data.submittingFeedback) this.loadExperimentLogById(e.currentTarget.dataset.id, { scroll: true });
  },
  jumpFillPendingExperiment(e) {
    this.loadExperimentLogById(e.currentTarget.dataset.id, { scroll: true });
  },
  switchExpLadderBand(e) {
    const band = e.currentTarget.dataset.band === "moderate" ? "moderate" : "mild";
    const dialVal = band === "moderate" ? 5 : 3;
    const ladder = engine.getExperimentLadderByStage(this.data.activeChildStage, band);
    this.setData({
      expLadderBand: band,
      expLadderDialValue: dialVal,
      expLadderRuler: visuals.buildExperimentLadderRuler(dialVal),
      expLadder: ladder,
      selectedLadderItemId: ladder.items[0] ? ladder.items[0].id : "",
    });
    vibrateLight();
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.34 });
  },
  selectExpLadderDial(e) {
    const rawVal = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.value);
    if (!Number.isFinite(rawVal)) return;
    const ruler = visuals.buildExperimentLadderRuler(rawVal);
    const ladder = engine.getExperimentLadderByStage(this.data.activeChildStage, ruler.band);
    const closest = (ladder.items || []).slice().sort(
      (a, b) => Math.abs((a.defaultDistress || 3) - ruler.dialValue) - Math.abs((b.defaultDistress || 3) - ruler.dialValue)
    )[0];
    this.setData({
      expLadderDialValue: ruler.dialValue,
      expLadderRuler: ruler,
      expLadderBand: ruler.band,
      expLadder: ladder,
      selectedLadderItemId: closest ? closest.id : (ladder.items[0] ? ladder.items[0].id : ""),
    });
    vibrateLight();
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.34 });
  },
  pickLadderExperiment(e) {
    const id = String(e.currentTarget.dataset.id || "");
    if (!id) return;
    const matched = (this.data.expLadder.items || []).find((i) => i.id === id);
    const dialVal = matched && Number.isFinite(Number(matched.defaultDistress)) ? Number(matched.defaultDistress) : this.data.expLadderDialValue;
    const ruler = visuals.buildExperimentLadderRuler(dialVal);
    this.setData({
      selectedLadderItemId: id,
      expLadderDialValue: ruler.dialValue,
      expLadderRuler: ruler,
    });
    vibrateLight();
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.42 });
  },
  applyLadderToExperimentForm() {
    const item = (this.data.expLadder.items || []).find((i) => i.id === this.data.selectedLadderItemId) || (this.data.expLadder.items || [])[0];
    if (!item) return;
    this.recordMastery("experiment", "l2");
    this.scheduleCloudSync();
    this.refreshExpGapBars({
      activeTier: "l1",
      selectedSafeExpId: pf.CUSTOM_SAFE_EXPERIMENT_ID,
      customSafeExpLabel: item.label,
      worryText: item.worry,
      expectedSeverity: item.defaultSeverity,
      worryScore: item.defaultSeverity,
      expectedDistress: item.defaultDistress,
      afterRecorded: false,
      afterWorrySet: false,
      actualSeverity: 0,
      actualDistress: 0,
      actualText: "",
      editingExperimentLogId: "",
    });
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.32 });
    toastNone("已带入分龄微瑕实验，试试看吧");
  },
  toggleQuickCloseExperiment(e) {
    const id = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
    if (!id) return;
    const closing = this.data.quickCloseExpId === id;
    this.setData({
      quickCloseExpId: closing ? "" : id,
      quickCloseActualSeverity: 1,
      quickCloseActualDistress: 2,
    });
  },
  pickQuickCloseSeverity(e) {
    const raw = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.score);
    if (!Number.isFinite(raw)) return;
    vibrateLight();
    this.setData({ quickCloseActualSeverity: Math.max(0, Math.min(10, Math.round(raw))) });
  },
  pickQuickCloseDistress(e) {
    const raw = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.score);
    if (!Number.isFinite(raw)) return;
    vibrateLight();
    this.setData({ quickCloseActualDistress: Math.max(0, Math.min(10, Math.round(raw))) });
  },
  commitQuickCloseExperiment(e) {
    const id = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || this.data.quickCloseExpId || "");
    if (!id) return;
    const raw = pf.filterExperimentLogs(pf.loadPracticeLogs(), 30).find((item) => item && item.id === id);
    if (!raw) {
      toastNone("这条记录已不在近期记录中");
      return;
    }
    const base = ws.normalizeExperimentEntry(raw);
    const actSev = Math.max(0, Math.min(10, Math.round(Number(this.data.quickCloseActualSeverity) || 0)));
    const actDis = Math.max(0, Math.min(10, Math.round(Number(this.data.quickCloseActualDistress) || 0)));
    const updated = {
      ...base,
      actualSeverity: actSev,
      actualDistress: actDis,
      afterWorryScore: actSev,
      afterRecorded: true,
      afterWorrySet: true,
      actualText: base.actualText || `实测后果 ${actSev} 分，实际难受 ${actDis} 分，比担心的平稳。`,
    };
    pf.saveExperimentLogActual(id, updated);
    this.recordMastery("experiment", "l3");
    if (typeof api.trackProductEvent === "function") {
      api.trackProductEvent("workshop_step_completed", { workshop_key: "experiment", tier: "l3" }).catch(() => {});
    }
    vibrateLight();
    this.setData({ quickCloseExpId: "" });
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.42 });
    toastNone("已原地补记本次现实核对");
  },

  /* ---------- 工坊 4：先降温再对自己说 ---------- */
  onUpTempChange(e) {
    const val = Number(e.detail.value);
    const shouldGround = val >= 8;
    if (shouldGround) {
      this.stopBreathTimer();
      if (this.inkStage) this.inkStage.pause();
    } else {
      this.stopGroundingTimer();
    }
    const patch = {
      upTemp: val,
      groundingActive: shouldGround,
      groundingLeft: shouldGround ? 60 : this.data.groundingLeft,
      groundingCompletedNotice: shouldGround ? false : this.data.groundingCompletedNotice,
    };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  stopGroundingTimer() {
    this.stopActiveCountdown();
  },
  toggleGroundingTimer() {
    if (this.data.groundingRunning) { this.stopActiveCountdown(); return; }
    this.startManagedCountdown("grounding", () => {
      const next = this.data.groundingLeft - 1;
      if (next <= 0) {
        this.stopActiveCountdown();
        const patch = { groundingLeft: 0, groundingActive: false, groundingCompletedNotice: true };
        Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
        this.setData(patch);
        return;
      }
      this.setData({ groundingLeft: next });
    }, { groundingRunning: true, groundingLeft: this.data.groundingLeft <= 0 ? 60 : this.data.groundingLeft });
  },
  dismissGroundingPause() {
    this.stopActiveCountdown();
    const patch = { groundingActive: false, groundingCompletedNotice: true };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },
  toggleBodyPart(e) {
    const part = e.currentTarget.dataset.part || "";
    if (!part) return;
    const cur = this.data.selectedBodyParts || [];
    const next = cur.includes(part) ? cur.filter((i) => i !== part) : cur.concat(part);
    this.setData({ selectedBodyParts: next, selectedBodyMap: buildSelectedMap(next) });
  },
  stopBreathTimer() {
    this.stopActiveCountdown();
  },
  toggleBreathCountdown() {
    if (this.data.breathRunning) { this.stopActiveCountdown(); return; }
    this.startManagedCountdown("breath", () => {
      const next = this.data.breathLeft - 1;
      if (next <= 0) { this.stopActiveCountdown(); this.setData({ breathLeft: 0, breathPhaseKind: "", breathPhaseText: "已完成 30 秒呼吸" }); return; }
      const inhale = (30 - next) % 10 < 4;
      this.setData({ breathLeft: next, breathPhaseKind: inhale ? "inhale" : "exhale", breathPhaseText: inhale ? "慢慢吸气（4 秒）" : "拉长呼气（6 秒）" });
    }, { breathRunning: true, breathLeft: this.data.breathLeft <= 0 ? 30 : this.data.breathLeft, breathPhaseKind: "inhale", breathPhaseText: "慢慢吸气（4 秒）" });
  },
  pickFriendComfortPreset(e) { this.setData({ friendComfortText: String(e.currentTarget.dataset.text || ""), userEditedFriendComfort: true }); },
  onFriendComfortInput(e) { this.setData({ friendComfortText: e.detail.value, userEditedFriendComfort: true }); },
  flipComfortToSelf() {
    if (this.flipTimer) clearTimeout(this.flipTimer);
    const parts = this.data.selectedBodyParts || [];
    const auto = parts.length ? `此刻情绪在 ${this.data.upTemp} 分，${parts.join("、")}，我确实觉得不好受。` : `此刻情绪在 ${this.data.upTemp} 分，我心里确实绷得很紧。`;
    this.setData({
      flippedToSelf: true,
      flipTransitioning: true,
      selfNoticeText: this.data.selfNoticeText || auto,
      selfKindText: engine.flipFriendSentenceToSelf(this.data.friendComfortText),
    });
    this.flipTimer = setTimeout(() => { this.flipTimer = null; if (!this._disposed) this.setData({ flipTransitioning: false }); }, 180);
  },
  onSelfNoticeInput(e) { this.setData({ selfNoticeText: e.detail.value }); },
  pickCommonHumanityChip(e) { this.setData({ selfCommonText: String(e.currentTarget.dataset.text || "") }); },
  onSelfCommonInput(e) { this.setData({ selfCommonText: e.detail.value }); },
  onSelfKindInput(e) { this.setData({ selfKindText: e.detail.value }); },
  selectBodyHotspot(e) {
    const id = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "");
    const spot = (engine.UP_BODY_HOTSPOTS || []).find((item) => item.id === id);
    if (!spot) return;
    vibrateLight();
    this.setData({
      activeBodyHotspotId: spot.id,
      activeBodyHotspot: spot,
      brakeSignalText: spot.signal,
      brakeActionText: spot.action,
    });
    this.triggerWorkshopInkFx("ink-bloom", { x: 0.36, y: 0.34 });
  },
  pickBrakeSignal(e) {
    const text = String(e.currentTarget.dataset.text || "");
    const spotId = engine.findBodyHotspotBySignal(text);
    const spot = (engine.UP_BODY_HOTSPOTS || []).find((item) => item.id === spotId) || this.data.activeBodyHotspot;
    this.setData({
      brakeSignalText: text,
      ...(spot ? { activeBodyHotspotId: spot.id, activeBodyHotspot: spot } : {}),
    });
    if (spotId) this.triggerWorkshopInkFx("ink-bloom", { x: 0.36, y: 0.34 });
  },
  onBrakeSignalInput(e) { this.setData({ brakeSignalText: e.detail.value }); },
  pickBrakeAction(e) {
    vibrateLight();
    this.setData({ brakeActionText: String(e.currentTarget.dataset.text || "") });
  },
  onBrakeActionInput(e) { this.setData({ brakeActionText: e.detail.value }); },
  pickBrakePlanB(e) { this.setData({ brakePlanBText: String(e.currentTarget.dataset.text || "") }); },
  onBrakePlanBInput(e) { this.setData({ brakePlanBText: e.detail.value }); },
  jumpSootheCard(nextIdx) {
    const list = this.data.soothingLibrary || [];
    if (!list.length) return;
    const safe = ((nextIdx % list.length) + list.length) % list.length;
    vibrateLight();
    this.setData({ sootheDeckIndex: safe, currentSootheCard: list[safe] });
    this.triggerWorkshopInkFx("ink-bloom", { x: 0.5, y: 0.32 });
  },
  prevSootheCard() { this.jumpSootheCard((Number(this.data.sootheDeckIndex) || 0) - 1); },
  nextSootheCard() { this.jumpSootheCard((Number(this.data.sootheDeckIndex) || 0) + 1); },
  drawRandomSootheCard() {
    const list = this.data.soothingLibrary || [];
    if (list.length <= 1) {
      if (list.length === 1) this.jumpSootheCard(0);
      return;
    }
    const cur = Number(this.data.sootheDeckIndex) || 0;
    let pick = Math.floor(Math.random() * list.length);
    if (pick === cur) pick = (cur + 1) % list.length;
    this.jumpSootheCard(pick);
  },
  togglePinSoothingQuote(e) {
    const id = String(e.currentTarget.dataset.id || "");
    const nextPinned = this.data.pinnedSootheId === id ? "" : id;
    writePinnedSootheId(nextPinned);
    const nextLib = engine.buildPersonalSoothingLibrary(pf.loadCoolDownNotes(), nextPinned);
    const nextIdx = nextLib.length ? Math.max(0, Math.min(nextLib.length - 1, Number(this.data.sootheDeckIndex) || 0)) : 0;
    this.setData({
      pinnedSootheId: nextPinned,
      soothingLibrary: nextLib,
      sootheDeckIndex: nextIdx,
      currentSootheCard: nextLib[nextIdx] || null,
    });
    if (nextPinned) {
      this.recordMastery("up", "l3");
      this.scheduleCloudSync();
      this.triggerWorkshopInkFx("warm-seal", { x: 0.5, y: 0.32 });
    }
    toastNone(nextPinned ? "已置顶这句急救安抚话" : "已取消置顶");
  },
  copyTextToClipboard(e) {
    const text = String(e.currentTarget.dataset.text || "").trim();
    if (!text) return;
    vibrateLight();
    if (typeof wx !== "undefined" && typeof wx.setClipboardData === "function") {
      wx.setClipboardData({ data: text, success: () => toastNone("已复制这句话") });
    }
  },
  speakQuoteLine(e) {
    const text = String(e.currentTarget.dataset.text || "").trim();
    if (!text || this._disposed) return;
    if (!this.sootheSpeaker) this.sootheSpeaker = createGentleSpeaker();
    if (this.data.sootheSpeaking && this.data.sootheActiveText === text) {
      this.sootheSpeaker.stop((s) => { if (!this._disposed) this.setData({ sootheSpeaking: s.speaking, sootheSubtitle: s.subtitle, sootheActiveText: "" }); });
      return;
    }
    this.stopActiveCountdown();
    this.stopAllAudio();
    this.setData({ sootheActiveText: text });
    this.sootheSpeaker.play({
      audioUrl: "", text,
      onStateChange: (s) => { if (!this._disposed) this.setData({ sootheSpeaking: Boolean(s.speaking), sootheSubtitle: s.subtitle || "", ...(s.speaking ? {} : { sootheActiveText: "" }) }); },
    });
  },

  /* ---------- 工坊 5：气话换法翻卡 ---------- */
  async loadPhraseLibraryData() {
    if (this._disposed || typeof api.getPhraseLibrary !== "function") return;
    this._phraseLibraryLoaded = true;
    const reqId = this._phraseLoadId = (this._phraseLoadId || 0) + 1;
    try {
      const payload = await api.getPhraseLibrary();
      if (this._disposed || reqId !== this._phraseLoadId || !payload) return;
      const scenesMeta = Array.isArray(payload.scenes) && payload.scenes.length ? payload.scenes : engine.FALLBACK_PHRASE_SCENES;
      const phraseScenes = scenesMeta.map((s) => (typeof s === "string" ? s.trim() : String((s && s.scene) || "").trim())).filter(Boolean);
      const allSwaps = Array.isArray(payload.swaps) && payload.swaps.length ? payload.swaps : engine.FALLBACK_PHRASE_SWAPS;
      const allPhrases = Array.isArray(payload.phrases) ? payload.phrases : [];
      const customScene = phraseScenes.includes(this.data.customPhraseScene) ? this.data.customPhraseScene : (phraseScenes[0] || "作业拖延");
      this.setData({
        phraseScenesMeta: scenesMeta,
        phraseScenes,
        allSwaps,
        allPhrases,
        customPhraseScene: customScene,
        customPhraseSuggestions: this.buildCustomPhraseSuggestions(customScene, allPhrases, allSwaps),
      }, () => this.refreshPhraseDeckState(false));
    } catch (e) {
      this.refreshPhraseDeckState(false);
    }
  },

  async loadRecentDiarySnippets() {
    if (this._disposed) return;
    this._diarySnippetsLoaded = true;
    if (!isLoggedIn() || typeof api.listDiaries !== "function") {
      this.setData({
        recentDiarySnippets: [],
        diarySnippetsNotice: "登录后可一键带入近期日记里的原话，现在也可以直接写下常脱口而出的那一句。",
      });
      return;
    }
    const session = captureAuthSession();
    const reqId = this._diaryLoadId = (this._diaryLoadId || 0) + 1;
    try {
      const res = await api.listDiaries({ limit: 5 });
      if (this._disposed || reqId !== this._diaryLoadId || !isCurrentAuthSession(session)) return;
      const snippets = engine.extractDiarySnippetsForPhrases(res, 5);
      this.setData({
        recentDiarySnippets: snippets,
        diarySnippetsNotice: snippets.length ? "" : "近期还没有日记片段，先直接写下最近容易脱口而出的那一句气话即可。",
      });
    } catch (e) {
      if (!this._disposed && reqId === this._diaryLoadId && isCurrentAuthSession(session)) {
        this.setData({
          recentDiarySnippets: [],
          diarySnippetsNotice: "暂时未能读取近期日记，你可以直接手写容易脱口而出的气话。",
        });
      }
    }
  },

  buildCustomPhraseSuggestions(scene, allPhrases, allSwaps) {
    const pList = (Array.isArray(allPhrases) ? allPhrases : this.data.allPhrases || []).filter((i) => i && i.scene === scene).map((i) => engine.stripOuterQuotes(i.text));
    const sList = (Array.isArray(allSwaps) ? allSwaps : this.data.allSwaps || []).filter((i) => i && i.scene === scene).map((i) => engine.stripOuterQuotes(i.better_phrase));
    const merged = [...new Set([...sList, ...pList].filter(Boolean))].slice(0, 4);
    return merged.length ? merged : ["我看你现在有点累，我们先一起开个头再歇五分钟好吗？", "我刚才太急了，先停三秒，我们慢慢把这件事说清楚。"];
  },

  refreshPhraseDeckState(resetIndex = true) {
    if (this._disposed) return;
    const customSwaps = pf.loadCustomSwapCards();
    const tonight = pf.loadTonightPhrases();
    const filterScenes = ["全部", ...(customSwaps.length ? ["我写的"] : []), ...(this.data.phraseScenes || [])];
    const activeScene = filterScenes.includes(this.data.activePhraseScene) ? this.data.activePhraseScene : "全部";
    const deck = engine.buildPhraseDeck({
      allSwaps: this.data.allSwaps,
      customSwaps,
      scene: activeScene,
      savedOnly: this.data.phrasesSavedOnly,
      tonightPhrases: tonight,
    });
    const nextIdx = resetIndex || this.data.swapIndex >= deck.length ? 0 : this.data.swapIndex;
    const current = deck[nextIdx] || null;
    const savedSet = new Set(tonight.map(engine.stripOuterQuotes));
    const suggestions = this.buildCustomPhraseSuggestions(this.data.customPhraseScene);
    this.setData({
      phraseFilterScenes: filterScenes,
      activePhraseScene: activeScene,
      customSwapCards: customSwaps,
      tonightPhrases: tonight,
      sceneSwaps: deck,
      swapIndex: nextIdx,
      swapIndexDisplay: String(Math.max(1, nextIdx + 1)).padStart(2, "0"),
      swapTotalDisplay: String(Math.max(1, deck.length)).padStart(2, "0"),
      currentSwap: current,
      swapFlipped: resetIndex ? false : this.data.swapFlipped,
      currentSwapSaved: Boolean(current && savedSet.has(current.better_phrase)),
      sceneReplyGuides: engine.collectSceneReplyGuides(this.data.phraseScenesMeta, activeScene),
      customPhraseSuggestions: suggestions,
    });
  },

  selectPhraseScene(e) {
    const scene = String(e.currentTarget.dataset.scene || "全部");
    this.cleanupTimersAndAudio();
    this.setData({ activePhraseScene: scene }, () => this.refreshPhraseDeckState(true));
  },
  togglePhrasesSavedOnly() {
    this.cleanupTimersAndAudio();
    this.setData({ phrasesSavedOnly: !this.data.phrasesSavedOnly }, () => this.refreshPhraseDeckState(true));
  },
  toggleSwapFlip() {
    if (this.data.swapFlipping || this._disposed) return;
    if (this.swapSpeaker) this.swapSpeaker.stop((s) => { if (!this._disposed) this.setData({ swapSpeaking: s.speaking, swapSubtitle: s.subtitle }); });
    vibrateLight();
    const target = !this.data.swapFlipped;
    this.setData({ swapFlipping: true });
    this.swapFlipTimer = setTimeout(() => {
      if (this._disposed) { this.swapFlipTimer = null; return; }
      this.setData({ swapFlipped: target }, () => {
        this.swapFlipTimer = setTimeout(() => {
          this.swapFlipTimer = null;
          if (!this._disposed) this.setData({ swapFlipping: false });
        }, 30);
      });
    }, 150);
  },
  prevSwap() {
    const list = this.data.sceneSwaps || [];
    if (list.length <= 1) return;
    const nextIdx = (this.data.swapIndex - 1 + list.length) % list.length;
    this.jumpSwapIndex(nextIdx);
  },
  nextSwap() {
    const list = this.data.sceneSwaps || [];
    if (list.length <= 1) return;
    const nextIdx = (this.data.swapIndex + 1) % list.length;
    this.jumpSwapIndex(nextIdx);
  },
  jumpSwapIndex(idx) {
    if (this.swapSpeaker) this.swapSpeaker.stop((s) => { if (!this._disposed) this.setData({ swapSpeaking: s.speaking, swapSubtitle: s.subtitle }); });
    const swap = (this.data.sceneSwaps || [])[idx] || null;
    const savedSet = new Set((this.data.tonightPhrases || []).map(engine.stripOuterQuotes));
    this.setData({
      swapIndex: idx,
      swapIndexDisplay: String(idx + 1).padStart(2, "0"),
      currentSwap: swap,
      swapFlipped: false,
      swapFlipping: false,
      currentSwapSaved: Boolean(swap && savedSet.has(swap.better_phrase)),
    });
  },
  toggleSwapReadAlong() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.better_phrase || this._disposed) return;
    if (!this.swapSpeaker) this.swapSpeaker = createGentleSpeaker();
    if (this.data.swapSpeaking) {
      this.swapSpeaker.stop((s) => { if (!this._disposed) this.setData({ swapSpeaking: s.speaking, swapSubtitle: s.subtitle }); });
      return;
    }
    this.stopActiveCountdown();
    this.stopAllAudio();
    if (!this.data.swapFlipped) this.setData({ swapFlipped: true });
    const audioUrl = swap.audio_url && typeof api.buildMediaUrl === "function" ? api.buildMediaUrl(swap.audio_url) : (swap.audio_url || "");
    this.swapSpeaker.play({
      audioUrl,
      text: `先停三秒，放轻语气试着这样说。${swap.better_phrase}`,
      onStateChange: (s) => { if (!this._disposed) this.setData({ swapSpeaking: Boolean(s.speaking), swapSubtitle: s.subtitle || "" }); },
    });
  },
  saveCurrentSwapTonight() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.better_phrase) return;
    vibrateLight();
    const next = pf.saveTonightPhrase(swap.better_phrase);
    this.setData({
      tonightPhrases: next,
      currentSwapSaved: true,
      phraseFollowupItems: engine.buildPhraseFollowupItems(next, pf.loadCustomSwapCards(), pf.loadEffectivePhrases()),
    });
    this.scheduleCloudSync();
    toastNone("已收藏为今晚想试的一句");
  },
  deleteCurrentCustomSwap() {
    const swap = this.data.currentSwap;
    if (!swap || !swap.isCustom) return;
    pf.removeCustomSwapCard(swap.id);
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync(this._cloudHydrated ? ["custom_swaps"] : []);
    toastNone("已删除这张自建翻卡");
  },
  applyDiarySnippetToPhrase(e) {
    const text = String(e.currentTarget.dataset.text || "").trim();
    const scene = String(e.currentTarget.dataset.scene || "").trim();
    const patch = { customRawPhrase: text, customCraftFlipped: false, customInhaleFlash: true };
    if (scene && (this.data.phraseScenes || []).includes(scene)) {
      patch.customPhraseScene = scene;
      patch.customPhraseSuggestions = this.buildCustomPhraseSuggestions(scene);
    }
    if (this.inhaleTimer) clearTimeout(this.inhaleTimer);
    this.setData(patch);
    vibrateLight();
    this.triggerWorkshopInkFx("ink-bloom", { x: 0.5, y: 0.34 });
    this.inhaleTimer = setTimeout(() => {
      this.inhaleTimer = null;
      if (!this._disposed) this.setData({ customInhaleFlash: false });
    }, 240);
    toastNone("已吸入这条日记原话到正面");
  },
  selectCustomPhraseScene(e) {
    const scene = String(e.currentTarget.dataset.scene || "");
    if (!scene) return;
    this.setData({ customPhraseScene: scene, customPhraseSuggestions: this.buildCustomPhraseSuggestions(scene) });
  },
  onCustomRawPhraseInput(e) { this.setData({ customRawPhrase: e.detail.value }); },
  pickCustomBetterSuggestion(e) {
    vibrateLight();
    this.setData({ customBetterPhrase: String(e.currentTarget.dataset.text || ""), customCraftFlipped: true });
    this.triggerWorkshopInkFx("warm-seal", { x: 0.5, y: 0.38 });
  },
  onCustomBetterPhraseInput(e) { this.setData({ customBetterPhrase: e.detail.value }); },
  toggleCustomSaveTonight() { this.setData({ customSaveTonight: !this.data.customSaveTonight }); },
  toggleCustomCraftFlip() {
    if (this.data.customCraftFlipping || this._disposed) return;
    vibrateLight();
    const target = !this.data.customCraftFlipped;
    if (this.computeQuietSafetyLocked()) {
      this.setData({ customCraftFlipped: target });
      return;
    }
    this.setData({ customCraftFlipping: true });
    this.craftFlipTimer = setTimeout(() => {
      this.craftFlipTimer = null;
      if (this._disposed) return;
      this.setData({ customCraftFlipped: target, customCraftFlipping: false });
      this.triggerWorkshopInkFx("warm-seal", { x: 0.5, y: 0.38 });
    }, 130);
  },
  jumpFollowupCard(nextIdx) {
    const list = this.data.phraseFollowupItems || [];
    if (!list.length) return;
    const safe = ((nextIdx % list.length) + list.length) % list.length;
    vibrateLight();
    this.setData({ followupDeckIndex: safe, currentFollowupCard: list[safe], followupCardFlipped: false });
  },
  prevFollowupCard() { this.jumpFollowupCard((Number(this.data.followupDeckIndex) || 0) - 1); },
  nextFollowupCard() { this.jumpFollowupCard((Number(this.data.followupDeckIndex) || 0) + 1); },
  toggleFollowupCardFlip() {
    vibrateLight();
    this.setData({ followupCardFlipped: !this.data.followupCardFlipped });
  },
  onFollowupTouchStart(e) {
    const t = e && e.touches && e.touches[0];
    this._followupTouchX = t && typeof t.clientX === "number" ? t.clientX : null;
  },
  onFollowupTouchEnd(e) {
    const startX = this._followupTouchX;
    this._followupTouchX = null;
    const t = e && e.changedTouches && e.changedTouches[0];
    if (startX === null || !t || typeof t.clientX !== "number") return;
    const dx = t.clientX - startX;
    if (Math.abs(dx) < 36) return;
    if (dx < 0) this.nextFollowupCard();
    else this.prevFollowupCard();
  },
  markPhraseEffective(e) {
    const ds = e.currentTarget.dataset || {};
    const text = engine.stripOuterQuotes(ds.text || "");
    if (!text) return;
    vibrateLight();
    pf.saveEffectivePhrase({ scene: ds.scene || "亲子沟通", text, raw_phrase: ds.raw || "", source: "phrases_l3_followup" });
    this.recordMastery("phrases", "l3");
    if (typeof api.trackProductEvent === "function") {
      api.trackProductEvent("workshop_step_completed", { workshop_key: "phrases", tier: "l3" }).catch(() => {});
    }
    this.refreshAllDerivedCollections();
    this.scheduleCloudSync();
    this.triggerWorkshopInkFx("celadon-spark", { x: 0.5, y: 0.38 });
    toastNone("已盖章收入我家实测典藏");
  },
  tweakPhraseInL2(e) {
    const ds = e.currentTarget.dataset || {};
    const scene = (this.data.phraseScenes || []).includes(ds.scene) ? ds.scene : (this.data.phraseScenes[0] || "作业拖延");
    const patch = {
      activeTier: "l2",
      customPhraseScene: scene,
      customRawPhrase: ds.raw || this.data.customRawPhrase,
      customBetterPhrase: ds.text || "",
      customCraftFlipped: true,
      customPhraseSuggestions: this.buildCustomPhraseSuggestions(scene),
    };
    Object.assign(patch, this.computePrimarySubmitPatch({ ...this.data, ...patch }));
    this.setData(patch);
  },

  /* ---------- 扩展工坊（6 到 10 号）事件处理 ---------- */
  ...extHandlers.EXTENSION_PAGE_METHODS,

  /* ---------- 统一提交、风控分诊与即时反馈 ---------- */
  dismissQualityPrompt() { this.setData({ instantFeedbackMode: "" }); },
  submitForceWorkshop() { this.submitCurrentWorkshop(true); },

  buildSubmissionSpec() {
    const extSpec = extHandlers.buildExtensionSubmissionSpec(this);
    if (extSpec) return extSpec;
    const d = this.data;
    const w = d.activeWorkshop;
    const t = d.activeTier;
    const stageScene = `养育完美主义（${(d.activeStageProfile && d.activeStageProfile.label) || "通用养育"}）`;

    if (w === "referee" && t === "l2") {
      const reply = engine.buildCftProtectiveResponse({ worry: d.cftWorryText, thanks: d.cftThankText, decision: d.cftDecisionText });
      if (!reply) return { error: "请先完成至少一步保护初衷拆解" };
      return {
        kind: "pp_referee",
        text: reply,
        hasUserFreeText: true,
        scene: stageScene,
        intensity: d.refereeVolume,
        thought: d.refereeThought,
        behavior: d.cftDecisionText || reply,
        saveLocal: () => {
          pf.saveRefereeRewrite({ quote: d.refereeThought, volume: d.refereeVolume, reply, note: `保护初衷：${d.cftWorryText}` });
          pf.appendPracticeLog({ kind: "referee", title: "听懂裁判保护初衷", body: reply, thought: d.refereeThought });
          this.setData({ refereeKindReply: reply, userEditedRefereeReply: true });
          return true;
        },
      };
    }

    if (w === "pie" && t === "l2") {
      const anchor = engine.buildPieMicroBudgetAnchor({ role: d.pieBudgetRole, activity: d.pieBudgetActivity, dayLabel: d.pieBudgetDay });
      if (!anchor) return { error: "请先填写一件 15 分钟非育儿小事" };
      const text = `${anchor.trigger}：${anchor.action}`;
      return {
        kind: "pp_pie",
        text,
        hasUserFreeText: true,
        scene: stageScene,
        intensity: 4,
        thought: anchor.trigger,
        behavior: anchor.action,
        saveLocal: () => {
          if (d.pieBudgetSyncAnchor) pf.saveIfThenAnchor(anchor);
          pf.appendPracticeLog({ kind: "pie", title: `15 分钟微预算（${anchor.role}）`, body: text });
          return true;
        },
      };
    }

    if (w === "up" && t === "l2") {
      const anchor = engine.buildBodyBrakeAnchor({ signal: d.brakeSignalText, action: d.brakeActionText, planB: d.brakePlanBText });
      if (!anchor) return { error: "请先填写最早冒头的身体前兆和 10 秒停顿动作" };
      const text = `当${anchor.trigger}时，立刻${anchor.action}`;
      return {
        kind: "pp_up",
        text,
        hasUserFreeText: true,
        scene: stageScene,
        intensity: d.upTemp,
        thought: anchor.trigger,
        behavior: anchor.action,
        saveLocal: () => {
          pf.saveIfThenAnchor(anchor);
          pf.appendPracticeLog({ kind: "cooldown", title: "早 10 秒身体刹车信号卡", body: text });
          return true;
        },
      };
    }

    if (w === "phrases") {
      if (t === "l2") {
        const raw = engine.stripOuterQuotes(d.customRawPhrase);
        const better = engine.stripOuterQuotes(d.customBetterPhrase);
        if (!raw || !better) return { error: "请先写下容易脱口而出的气话和想换成的说法" };
        const scene = d.customPhraseScene || (d.phraseScenes && d.phraseScenes[0]) || "作业拖延";
        return {
          kind: "pp_phrases",
          text: `少说：${raw}；换说：${better}`,
          hasUserFreeText: true,
          scene,
          intensity: 5,
          thought: raw,
          behavior: better,
          saveLocal: () => {
            pf.saveCustomSwapCard({ scene, raw_phrase: raw, better_phrase: better });
            if (d.customSaveTonight) pf.saveTonightPhrase(better);
            pf.appendPracticeLog({ kind: "phrases", title: `自建气话翻卡（${scene}）`, body: `换说：${better}`, thought: raw });
            this.setData({ customRawPhrase: "", customBetterPhrase: "", customCraftFlipped: false, activePhraseScene: "我写的" });
            return true;
          },
        };
      }
      const swap = d.currentSwap;
      if (!swap) return { error: "请先选择一张翻卡" };
      return {
        kind: "pp_phrases",
        text: `在${swap.scene}场景练习气话换法：${swap.better_phrase}`,
        hasUserFreeText: false,
        scene: swap.scene || stageScene,
        intensity: 4,
        thought: swap.raw_phrase,
        behavior: swap.better_phrase,
        saveLocal: () => {
          pf.appendPracticeLog({ kind: "phrases", title: `气话换法翻卡（${swap.scene}）`, body: `换说：${swap.better_phrase}`, thought: swap.raw_phrase });
          return true;
        },
      };
    }

    // 默认入门层复用既有 perfectionismWorkshops 提交规范（referee / pie / experiment / up）
    const spec = ws.buildWorkshopSubmissionSpec(d);
    if (!spec) return { error: "请先填写一件安全低后果小事" };
    const { effects } = spec;
    return {
      kind: `pp_${spec.workshop}`,
      text: spec.text,
      hasUserFreeText: spec.hasUserFreeText,
      scene: spec.scene,
      intensity: spec.intensity,
      thought: spec.thought,
      behavior: spec.behavior,
      saveLocal: () => {
        if (spec.workshop === "referee") {
          pf.saveLatestThought(effects.latestThought);
          pf.saveRefereeRewrite(effects.refereeRewrite);
          pf.appendPracticeLog(effects.practiceLog);
          return true;
        }
        if (spec.workshop === "pie") {
          pf.savePieSnapshot(effects.pieSnapshot);
          pf.appendPracticeLog(effects.practiceLog);
          return true;
        }
        if (spec.workshop === "experiment") {
          const record = effects.editingExperimentLogId
            ? pf.saveExperimentLogActual(effects.editingExperimentLogId, effects.experimentEntry)
            : pf.appendPracticeLog(effects.experimentEntry);
          if (!record) { toastNone("这条记录已不在近期记录中，请重新选择"); return false; }
          this.setData({ editingExperimentLogId: "" });
          return true;
        }
        pf.saveCoolDownNote(effects.coolDownNote);
        pf.appendPracticeLog(effects.practiceLog);
        return true;
      },
    };
  },

  async submitCurrentWorkshop(forceArg) {
    const force = forceArg === true;
    if (this.data.submittingFeedback || this._disposed || this.data.pendingReviewBlocked) return;
    const workshop = this.data.activeWorkshop;
    const tier = this.data.activeTier;
    const session = captureAuthSession();
    const reqId = this._feedbackReqId = (this._feedbackReqId || 0) + 1;

    const spec = this.buildSubmissionSpec();
    if (!spec || spec.error) {
      toastNone((spec && spec.error) || "请先补充当前内容再保存");
      return;
    }

    this.setData({ submittingFeedback: true });
    try {
      const review = await requestWritingFeedback(api, {
        kind: spec.kind,
        text: spec.text,
        scene: spec.scene,
        intensity: spec.intensity,
        thought: spec.thought,
        behavior: spec.behavior,
      });
      if (this._disposed || reqId !== this._feedbackReqId || this.data.activeWorkshop !== workshop || !isCurrentAuthSession(session)) return;
      if (review.crisisIntercept && review.safetyGuidance) {
        if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
          safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high", risk_level: "high" });
        }
        const safetyPatch = this.buildQuietSafetyPatch({ instantFeedbackMode: "crisis" });
        this.setData({
          ...safetyPatch,
          instantFeedbackMode: "crisis",
          crisisGuidance: review.safetyGuidance,
          feedbackBoundaryNote: "安全放在第一位，请优先联系身边可信赖的成年人或直接拨打下方官方求助热线。",
        });
        return;
      }
      if (!force && spec.hasUserFreeText && review.qualityCheck && review.qualityCheck.needsDetail) {
        this.setData({ instantFeedbackMode: "quality", qualityCheck: review.qualityCheck });
        return;
      }
      if (spec.saveLocal() === false) return;
      this.recordMastery(workshop, tier);
      if (typeof api.trackProductEvent === "function") {
        api.trackProductEvent("workshop_step_completed", { workshop_key: workshop, tier }).catch(() => {});
      }
      this.refreshAllDerivedCollections();
      this.scheduleCloudSync();
      const secondaryLabel = tier === "l1" ? "顺着这次去「深化」一步" : (tier === "l2" ? "去「沉淀」看我的积累" : "");
      this.setData({
        isGuest: !isLoggedIn(),
        instantFeedbackMode: "feedback",
        instantFeedback: review.feedback,
        feedbackSecondaryLabel: secondaryLabel,
        feedbackBoundaryNote: "这份即时回应仅用于日常陪伴与自我观察，不替代专业心理评估或医疗服务。",
      }, () => {
        if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
          wx.pageScrollTo({ selector: "#workshop-feedback-card", duration: 260, fail: () => {} });
        }
        this.triggerWorkshopInkFx("warm-seal", { x: 0.5, y: 0.3 });
      });
      toastNone("已记下这次练习");
    } catch (err) {
      if (!this._disposed && reqId === this._feedbackReqId && this.data.activeWorkshop === workshop) {
        toastNone((err && err.message) || "回应暂时未能生成，请稍后再试");
      }
    } finally {
      if (!this._disposed && reqId === this._feedbackReqId) this.setData({ submittingFeedback: false });
    }
  },
});
