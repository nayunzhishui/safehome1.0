// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { joinRules, firstSentence, sanitizeTheorySource } = require("../../utils/card-text");
const { getUiThemeClass } = require("../../utils/uiTheme");
const {
  CHILD_STAGE_OPTIONS,
  getChildStageProfile,
  loadChildStage,
  saveChildStage,
  canShowPendingClinicalContent,
  isPendingClinicalCard,
  MICRO_EXPERIMENT_OPTIONS,
  SAFE_EXPERIMENT_OPTIONS,
  CUSTOM_SAFE_EXPERIMENT_ID,
  PIE_PRESET_ROLES,
  PIE_SLICE_COLORS,
  PIE_INITIAL_NOW,
  PIE_MIN_SLICE_PCT,
  BODY_TENSION_OPTIONS,
  GROUNDING_STEPS,
  WORKSHOP_GUIDES,
  normalizePieSlices,
  updatePieSlicePercent,
  mergePieSlices,
  computePieBoundaries,
  hitTestPieBoundary,
  dragPieBoundary,
  describePieBalance,
  buildCloudStatePayload,
  pullPerfectionismCloudState,
  pushPerfectionismCloudState,
  loadLatestThought,
  saveLatestThought,
  loadPracticeLogs,
  appendPracticeLog,
  filterExperimentLogs,
  saveExperimentLogActual,
  loadPieSnapshots,
  savePieSnapshot,
  replacePieSnapshots,
  loadRefereeRewrites,
  saveRefereeRewrite,
  replaceRefereeRewrites,
  loadCoolDownNotes,
  saveCoolDownNote,
  replaceCoolDownNotes,
} = require("../../utils/perfectionismFlow");
const {
  fetchWorkshopVideoUrl,
  requestWritingFeedback,
  createGentleSpeaker,
} = require("../../utils/companionGuides");

const api = createSafeHomeApi();

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function safeDecode(raw) {
  if (!raw) return "";
  try {
    return decodeURIComponent(String(raw));
  } catch (error) {
    return String(raw);
  }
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
const LATEST_TRAINING_RECOMMENDATION_KEY = "safehome:latestTrainingRecommendation";
const INTERNAL_TOKEN_RE = /(^|_)(SCS|RSCA|HPLP|PRFQ|RFQ|PSSS|student|self|scs|rsca|hplp|prfq|rfq|psss)(_|$)|^[a-z]+_[a-z0-9_]+$/;
const PIE_CANVAS_SIZE = 240;
const PIE_CENTER = 120;
const PIE_RADIUS = 86;
const REFEREE_DIAL_TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => ({
  value: v,
  deg: -120 + v * 24,
  major: v % 5 === 0,
}));
const REFEREE_DIAL_PRESETS = [0, 3, 5, 8, 10];

function refereeVolumeToDeg(vol) {
  const clamped = Math.max(0, Math.min(10, Math.round(Number(vol) || 0)));
  return -120 + clamped * 24;
}

function getDevicePixelRatio() {
  try {
    if (typeof wx !== "undefined" && typeof wx.getWindowInfo === "function") {
      const info = wx.getWindowInfo();
      if (info && Number(info.pixelRatio) > 0) return Number(info.pixelRatio);
    }
    if (typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function") {
      const sys = wx.getSystemInfoSync();
      if (sys && Number(sys.pixelRatio) > 0) return Number(sys.pixelRatio);
    }
  } catch (error) {
    // fallback below
  }
  return 2;
}

function isUserFacingTag(tag) {
  if (!tag || typeof tag !== "string") return false;
  if (INTERNAL_TOKEN_RE.test(tag)) return false;
  return /[\u4e00-\u9fa5]/.test(tag);
}

function formatRecommendationSource(tags, cardIds, topic) {
  if (topic) {
    return `${topic}练习：按自己的节奏挑一张，不必全部做完。`;
  }
  if (cardIds && cardIds.length) {
    return "来自本次测评结果，先推荐一张最容易完成的小练习。";
  }
  const visibleTags = (tags || []).filter(isUserFacingTag).slice(0, 3);
  if (visibleTags.length) {
    return `来自这次记录中的${visibleTags.join("、")}线索。`;
  }
  return "来自这次记录或测评结果中的可练习线索。";
}

function formatDose(frequency, minutes) {
  const parts = [];
  if (minutes) parts.push(`每次约 ${minutes} 分钟`);
  if (frequency) parts.push(String(frequency).replace(/([一-龥])(\d)/g, "$1 $2").replace(/(\d)([一-龥])/g, "$1 $2"));
  return parts.length ? parts.join("，") : "按个人节奏练习";
}

function splitCards(cards) {
  return {
    cards,
    primaryCard: cards[0] || null,
    alternativeCards: cards.slice(1),
  };
}

function storedAssessmentReason(cardIds) {
  let stored = null;
  try {
    stored = wx.getStorageSync(LATEST_TRAINING_RECOMMENDATION_KEY);
  } catch (error) {
    stored = null;
  }
  if (!stored || !stored.reason || !Array.isArray(stored.cardIds)) return "";
  if (!cardIds.some((cardId) => stored.cardIds.includes(cardId))) return "";
  const lead = String(stored.reason).split("。")[0].trim();
  return lead ? `测一测结果：${lead}。` : "";
}

function cloneSlices(list) {
  return (list || []).map((item) => ({ ...item }));
}

function buildSelectedMap(list) {
  const map = {};
  (list || []).forEach((item) => {
    map[item] = true;
  });
  return map;
}

function buildRefereeReply(volume) {
  if (volume <= 2) {
    return "这个声音还在背景里，但此刻它不用替我做决定。我今晚确实累了，先缓一口气。";
  }
  if (volume <= 5) {
    return "我知道你怕我把孩子带歪。但我今晚确实累了，先降半度，等会儿再温和地补一句。";
  }
  return "这会儿脑子里的苛责声有点大，先不急着跟它争辩，把它当成提醒我“太绷紧了”的信号。";
}

function flipFriendToSelf(text) {
  const clean = String(text || "").trim();
  if (!clean) {
    return "我今天已经撑了很久了，刚才绷紧一下不代表我不够用心，先给自己缓一口气。";
  }
  return clean.replace(/你/g, "我").replace(/她/g, "我自己");
}

function computePieAngles(slices) {
  let start = -Math.PI / 2;
  return (slices || []).map((slice) => {
    const sweep = (slice.pct / 100) * Math.PI * 2;
    const end = start + sweep;
    const mid = start + sweep / 2;
    const geom = { id: slice.id, start, end, mid };
    start = end;
    return geom;
  });
}

function hitTestPieSlice(geoms, x, y) {
  const dx = x - PIE_CENTER;
  const dy = y - PIE_CENTER;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist > PIE_RADIUS + 26) return null;
  let angle = Math.atan2(dy, dx);
  if (angle < -Math.PI / 2) angle += Math.PI * 2;
  return geoms.find((g) => angle >= g.start && angle <= g.end) || geoms[0] || null;
}

const initialNowBalance = describePieBalance(PIE_INITIAL_NOW, "mother");
const initialStageProfile = getChildStageProfile("all");

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    loading: true,
    errorMessage: "",
    errorDetail: "",
    diaryId: "",
    tags: [],
    tagsText: "",
    librarySource: false,
    cardIds: [],
    cards: [],
    primaryCard: null,
    alternativeCards: [],
    practiceMessage: "",
    expandedCardId: "",
    feedbackEvaluationSaving: false,

    // 松动完美四套交互微练（UIproduct3 零违规）
    perfectionismGuidedMode: false,
    cohortLabel: "家长自我苛责专题",
    cloudSyncNote: "",
    showPendingPreviewBanner: false,
    pendingPreviewBannerText: "",
    pendingReviewBlocked: false,
    pendingReviewBlockedNotice: "",
    childStageOptions: CHILD_STAGE_OPTIONS,
    activeChildStage: initialStageProfile.id,
    activeStageProfile: initialStageProfile,
    stageDrawerOpen: false,
    userEditedRefereeThought: false,
    userEditedFriendComfort: false,
    activeWorkshop: "referee", // referee | pie | experiment | up
    guideStripExpanded: false,
    currentGuide: WORKSHOP_GUIDES.referee,
    currentGuideVideoUrl: "",
    guidedTitle: "内在裁判调音台",
    guidedDuration: 3,

    // 1. 内在裁判调音台（含真实刻度盘指针）
    refereeThought: initialStageProfile.refereeThought,
    editingThought: false,
    thoughtExternalized: false,
    refereeSpeaking: false,
    refereeSubtitle: "",
    refereeInitialVolume: 10,
    refereeVolume: 10,
    refereeDialDeg: refereeVolumeToDeg(10),
    refereeDialTicks: REFEREE_DIAL_TICKS,
    refereeDialPresets: REFEREE_DIAL_PRESETS,
    refereeKindReply: buildRefereeReply(10),
    experimentOptions: initialStageProfile.microExperiments,
    selectedExperimentId: initialStageProfile.microExperiments[0].id,
    refereeNote: "",

    // 2. 自我价值饼图（触摸拉出/推回 + 百分比滑块联动 + 切开 + 两块合并 + 双态对照）
    pieMode: "now", // now | ease
    nowSlices: cloneSlices(initialNowBalance.normalized),
    easeSlices: cloneSlices(initialNowBalance.normalized),
    easePreviewSlices: cloneSlices(initialNowBalance.normalized),
    easeEdited: false,
    pieEditorOpen: false,
    pieEditorTab: "split",
    activeSlices: initialNowBalance.normalized,
    pulledSliceId: "mother",
    pulledSliceSummary: initialNowBalance.pulledSummary,
    pieNowSummary: initialNowBalance.compactSummary,
    pieEaseSummary: "切换后将从当前分配开始微调",
    piePresetRoles: PIE_PRESET_ROLES,
    customRoleInput: "",
    mergeMode: false,
    mergeSelectedIds: [],
    mergeSelectedMap: {},
    mergeCustomLabel: "",
    pieNote: "",
    pieSnapshots: [],

    // 3. 微瑕小实验
    safeExperimentOptions: initialStageProfile.safeExperiments,
    selectedSafeExpId: initialStageProfile.safeExperiments[0].id,
    customSafeExpLabel: "",
    recentExperimentLogs: [],
    editingExperimentLogId: "",
    worryScore: 7,
    afterWorryScore: 0,
    afterWorrySet: false,
    worryText: initialStageProfile.safeExperiments[0].worry,
    actualText: "",

    // 4. 先降温再书写（≥8 分着陆暂停 + 身体紧绷部位 + 30 秒呼吸 + 翻转给自己）
    upTemp: 6,
    groundingActive: false,
    groundingRunning: false,
    groundingLeft: 60,
    groundingSteps: GROUNDING_STEPS,
    bodyTensionOptions: BODY_TENSION_OPTIONS,
    selectedBodyParts: ["胸口发紧"],
    selectedBodyMap: buildSelectedMap(["胸口发紧"]),
    breathRunning: false,
    breathLeft: 30,
    breathPhaseKind: "", // "" | "inhale" | "exhale"
    breathPhaseText: "准备开始",
    friendComfortText: "你今天已经撑了一整天了，刚才急了一下，不代表你不是好家长。",
    flippedToSelf: false,
    flipTransitioning: false,
    selfNoticeText: "",
    selfCommonText: "很多正在带娃的家长，累到傍晚也会绷不住。",
    selfKindText: "",

    // 统一写后温柔质检 / 危机引导 / 三段式即时回应
    submittingFeedback: false,
    instantFeedbackMode: "", // "" | "quality" | "feedback" | "crisis"
    crisisGuidance: { title: "", message: "", steps: [] },
    qualityCheck: {},
    instantFeedback: {},
    feedbackBoundaryNote: "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。",
  },

  breathTimer: null,
  groundingTimer: null,
  flipTimer: null,
  refereeSpeaker: null,
  pieGeoms: [],
  pieDrag: null,
  pieCanvasRect: null,
  pieCanvasNode: null,
  pieCanvasCtx: null,
  pieCanvasSize: { width: PIE_CANVAS_SIZE, height: PIE_CANVAS_SIZE },
  cloudSyncTimer: null,

  onLoad(options = {}) {
    this._disposed = false;
    const rawCardIdsText = safeDecode(options.card_ids || "");
    const rawCardIds = rawCardIdsText ? rawCardIdsText.split(",").filter(Boolean) : [];
    const wantsPerfectionismRoute = options.mode === "perfectionism"
      || rawCardIds.some((id) => isPendingClinicalCard(id));
    // 兼容历史消息与旧书签：非《松动完美》工坊的普通训练卡入口在微信真实环境中一步直达统一 4 步手账卡页
    if (!wantsPerfectionismRoute && typeof wx !== "undefined" && typeof wx.redirectTo === "function") {
      const queryParts = Object.keys(options || {})
        .filter((key) => options[key] !== undefined && options[key] !== null && options[key] !== "")
        .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(safeDecode(options[key]))}`);
      const query = queryParts.join("&");
      wx.redirectTo({
        url: `/pages/task-detail/index${query ? `?${query}` : ""}`,
      });
      return;
    }
    this.refereeSpeaker = createGentleSpeaker();
    const pendingGate = canShowPendingClinicalContent();
    const tagsText = safeDecode(options.tags || "");
    const tags = tagsText ? tagsText.split(",").filter(Boolean) : [];
    const pendingBlocked = wantsPerfectionismRoute && !pendingGate.allowed;
    const isPerfectionismRoute = wantsPerfectionismRoute && pendingGate.allowed;
    const cardIds = pendingGate.allowed
      ? rawCardIds
      : rawCardIds.filter((id) => !isPendingClinicalCard(id));
    const librarySource = options.source === "library" && cardIds.length > 0;
    const topic = librarySource ? safeDecode(options.topic || "") || "全部练习" : "";
    const reasonText = !librarySource && cardIds.length ? storedAssessmentReason(cardIds) : "";
    const rawWorkshop = String(options.workshop || "").trim().toLowerCase();
    const mappedWorkshop = rawWorkshop === "cooling" ? "up" : rawWorkshop;
    const allowedWorkshops = ["referee", "pie", "experiment", "up"];
    const workshop = allowedWorkshops.includes(mappedWorkshop) ? mappedWorkshop : "referee";
    const cohortParam = safeDecode(options.cohortLabel || options.cohort || "").trim();
    const cohortLabel = cohortParam || "家长自我苛责专题";
    const resolvedStageId = options.stage ? saveChildStage(options.stage).id : loadChildStage();
    const stageProfile = getChildStageProfile(resolvedStageId);
    const savedThought = loadLatestThought();
    const isDefaultSeedThought = savedThought === "你又没忍住吼他，你根本不是个合格的妈妈。";
    const initialThought = isDefaultSeedThought ? stageProfile.refereeThought : savedThought;

    this.setData({
      uiThemeClass: getUiThemeClass(),
      tags,
      tagsText: pendingBlocked
        ? "该专项练习审校中，已为你优先展示已审校的常规小练习。"
        : (reasonText || formatRecommendationSource(tags, cardIds, topic)),
      librarySource,
      cardIds,
      diaryId: safeDecode(options.diary_id || ""),
      perfectionismGuidedMode: isPerfectionismRoute,
      cohortLabel,
      showPendingPreviewBanner: isPerfectionismRoute && pendingGate.showPreviewBanner,
      pendingPreviewBannerText: isPerfectionismRoute ? pendingGate.previewBannerText : "",
      pendingReviewBlocked: pendingBlocked,
      pendingReviewBlockedNotice: pendingBlocked ? "该专项练习审校中，敬请期待。" : "",
      activeChildStage: stageProfile.id,
      activeStageProfile: stageProfile,
      experimentOptions: stageProfile.microExperiments,
      selectedExperimentId: stageProfile.microExperiments[0].id,
      safeExperimentOptions: stageProfile.safeExperiments,
      selectedSafeExpId: stageProfile.safeExperiments[0].id,
      worryText: stageProfile.safeExperiments[0].worry,
      friendComfortText: stageProfile.friendComfort,
      activeWorkshop: workshop,
      currentGuide: WORKSHOP_GUIDES[workshop] || WORKSHOP_GUIDES.referee,
      guidedTitle: "内在裁判调音台",
      refereeThought: initialThought,
      pieSnapshots: loadPieSnapshots(),
      recentExperimentLogs: filterExperimentLogs(loadPracticeLogs()),
    }, () => {
      if (this._disposed) return;
      if (isPerfectionismRoute) {
        this.loadWorkshopGuideVideo(workshop);
        if (workshop === "pie") {
          this.refreshPieView();
        }
        this.syncPerfectionismFromCloud();
      }
    });
    this.loadCards(tags, cardIds);
  },

  onShow() {
    this.setData({
      uiThemeClass: getUiThemeClass(),
      recentExperimentLogs: filterExperimentLogs(loadPracticeLogs()),
    });
    if (this.pieCanvasRect) this.refreshPieCanvasRect();
    if (this.data.perfectionismGuidedMode && isLoggedIn()) {
      this.syncPerfectionismFromCloud();
    }
  },

  onHide() {
    this.cleanupTimersAndAudio();
  },

  onPageScroll(event) {
    const scrollTop = Number(event.scrollTop) || 0;
    if (this.pieCanvasRect) this.pieCanvasRect.top -= scrollTop - (this._pieScrollTop || 0);
    this._pieScrollTop = scrollTop;
    if (!this.pieCanvasRect || this._pieRectTimer) return;
    this._pieRectTimer = setTimeout(() => {
      this._pieRectTimer = null;
      this.refreshPieCanvasRect();
    }, 100);
  },

  refreshPieCanvasRect() {
    if (typeof wx.createSelectorQuery !== "function") return;
    const scrollTop = this._pieScrollTop || 0;
    wx.createSelectorQuery().in(this).select("#valuePieCanvas").boundingClientRect().exec((res) => {
      const rect = res && res[0];
      if (!rect || this._disposed) return;
      this.pieCanvasRect = { left: rect.left, top: rect.top - ((this._pieScrollTop || 0) - scrollTop), width: rect.width, height: rect.height };
    });
  },

  onUnload() {
    this._disposed = true;
    this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    this.cleanupTimersAndAudio();
  },

  cleanupTimersAndAudio() {
    if (this._pieRectTimer) clearTimeout(this._pieRectTimer);
    this._pieRectTimer = null;
    this.stopBreathTimer();
    this.stopGroundingTimer();
    if (this.cloudSyncTimer) {
      clearTimeout(this.cloudSyncTimer);
      this.cloudSyncTimer = null;
    }
    if (this.flipTimer) {
      clearTimeout(this.flipTimer);
      this.flipTimer = null;
    }
    if (this.refereeSpeaker) {
      if (this._disposed) {
        this.refereeSpeaker.stop();
        return;
      }
      this.refereeSpeaker.stop((state) => {
        if (this._disposed) return;
        this.setData({ refereeSpeaking: state.speaking, refereeSubtitle: state.subtitle });
      });
    }
  },

  buildCurrentCloudPayload() {
    const logs = loadPracticeLogs().slice(0, 10);
    const pieSnapshots = loadPieSnapshots();
    const refereeRewrites = loadRefereeRewrites();
    const coolDownNotes = loadCoolDownNotes();
    const repairRecords = this.data.selfKindText
      ? [{ kind_reply: this.data.selfKindText, temp: this.data.upTemp }]
      : [];
    return buildCloudStatePayload({
      slices: this.data.nowSlices,
      desiredSlices: this.data.easeSlices,
      easeEdited: this.data.easeEdited,
      pieSnapshots,
      refereeRewrites,
      coolDownNotes,
      refereeVolume: this.data.refereeVolume,
      worryScore: this.data.worryScore,
      afterWorrySet: this.data.afterWorrySet,
      afterWorryScore: this.data.afterWorryScore,
      coolingTemp: this.data.activeWorkshop === "up" || coolDownNotes.length ? this.data.upTemp : undefined,
      imperfectionList: logs.map((item) => ({
        ...(item.kind === "experiment" ? item : {}),
        title: item.title || "",
        body: item.body || "",
        date: item.dateLabel || "",
      })),
      repairRecords,
    });
  },

  async syncPerfectionismFromCloud() {
    if (!isLoggedIn() || this._cloudPulling || this._disposed) return;
    const session = captureAuthSession();
    this._cloudPulling = true;
    try {
      const result = await pullPerfectionismCloudState(api);
      if (this._disposed || !isCurrentAuthSession(session) || !result || !result.state) return;
      const remote = result.state;
      const patch = { cloudSyncNote: result.synced ? "已与云端同步" : "暂存本机，联网后自动同步" };
      const weights = remote.value_weights && typeof remote.value_weights === "object" ? remote.value_weights : null;
      const weightKeys = weights ? Object.keys(weights).filter((k) => Number(weights[k]) > 0) : [];
      if (weightKeys.length >= 2) {
        const hydrated = normalizePieSlices(weightKeys.map((label, idx) => ({
          id: `cloud-${idx}`,
          label,
          weight: Number(weights[label]) || 10,
          pct: Number(weights[label]) || 10,
          color: PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length],
        })));
        patch.nowSlices = hydrated;
        if (!this.data.easeEdited) {
          patch.easeSlices = cloneSlices(hydrated);
          patch.easePreviewSlices = cloneSlices(hydrated);
        }
      }
      const desired = remote.desired_value_weights && typeof remote.desired_value_weights === "object"
        ? remote.desired_value_weights
        : null;
      const desiredKeys = desired ? Object.keys(desired).filter((k) => Number(desired[k]) > 0) : [];
      if (desiredKeys.length >= 2) {
        const hydratedEase = normalizePieSlices(desiredKeys.map((label, idx) => ({
          id: `cloud-ease-${idx}`,
          label,
          weight: Number(desired[label]) || 10,
          pct: Number(desired[label]) || 10,
          color: PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length],
        })));
        patch.easeSlices = hydratedEase;
        patch.easePreviewSlices = hydratedEase;
        patch.easeEdited = true;
      }
      if (Array.isArray(remote.pie_snapshots) && remote.pie_snapshots.length) {
        patch.pieSnapshots = replacePieSnapshots([...loadPieSnapshots(), ...remote.pie_snapshots]);
      }
      if (Array.isArray(remote.referee_rewrites) && remote.referee_rewrites.length) {
        const rewrites = replaceRefereeRewrites([...loadRefereeRewrites(), ...remote.referee_rewrites]);
        if (!this.data.userEditedRefereeThought && rewrites[0] && rewrites[0].quote) {
          patch.refereeThought = rewrites[0].quote;
        }
      }
      if (Array.isArray(remote.cool_down_notes) && remote.cool_down_notes.length) {
        const notes = replaceCoolDownNotes([...loadCoolDownNotes(), ...remote.cool_down_notes]);
        if (notes[0] && !this.data.selfKindText && notes[0].self_kind) {
          patch.selfKindText = notes[0].self_kind;
        }
      }
      if (remote.judge_scales && typeof remote.judge_scales.volume === "number") {
        const vol = Math.max(0, Math.min(10, Math.round(remote.judge_scales.volume)));
        patch.refereeVolume = vol;
        patch.refereeDialDeg = refereeVolumeToDeg(vol);
        patch.refereeKindReply = buildRefereeReply(vol);
      }
      this.setData(patch, () => {
        if (!this._disposed && this.data.activeWorkshop === "pie") this.refreshPieView();
      });
    } catch (error) {
      if (!this._disposed && isCurrentAuthSession(session)) {
        this.setData({ cloudSyncNote: "暂存本机，稍后自动同步" });
      }
    } finally {
      this._cloudPulling = false;
    }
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
          await pushPerfectionismCloudState(null, payload);
          if (!this._disposed && isCurrentAuthSession(session)) {
            this.setData({ cloudSyncNote: "已暂存本机，登录后自动同步云端" });
          }
          return;
        }
        const res = await pushPerfectionismCloudState(api, payload);
        if (this._disposed || !isCurrentAuthSession(session)) return;
        this.setData({
          cloudSyncNote: res && res.synced
            ? (res.merged ? "已自动合并并同步至云端" : "已同步至云端")
            : "暂存本机，联网后自动同步",
        });
      } catch (error) {
        if (!this._disposed && isCurrentAuthSession(session)) {
          this.setData({ cloudSyncNote: "暂存本机，联网后自动同步" });
        }
      }
    }, 900);
  },

  async loadWorkshopGuideVideo(workshop) {
    if (this._disposed) return;
    const url = await fetchWorkshopVideoUrl(api, workshop).catch(() => "");
    if (this._disposed) return;
    if (this.data.activeWorkshop === workshop) {
      this.setData({ currentGuideVideoUrl: url });
    }
  },

  async loadCards(tags, cardIds = []) {
    const loadId = this._cardsLoadId = (this._cardsLoadId || 0) + 1;
    if (this._disposed) return;
    const pendingGate = canShowPendingClinicalContent();
    this.setData({ loading: true, errorMessage: "", errorDetail: "", practiceMessage: "" });

    try {
      const result = cardIds.length ? await api.listCards() : await api.recommendCards({ tags, limit: 3 });
      if (this._disposed || loadId !== this._cardsLoadId) return;
      const rawAllCards = result.items || [];
      const hadBlockedCardInResult = !pendingGate.allowed && rawAllCards.some((card) => isPendingClinicalCard(card));
      const allCards = pendingGate.allowed
        ? rawAllCards
        : rawAllCards.filter((card) => !isPendingClinicalCard(card));
      const cardMap = {};
      allCards.forEach((card) => {
        cardMap[card.id] = card;
      });
      const selectedCards = cardIds.length
        ? cardIds.map((cardId) => cardMap[cardId]).filter(Boolean)
        : allCards.slice(0, 3);
      const fallbackCards = selectedCards.length ? selectedCards : (pendingGate.allowed ? [] : allCards.slice(0, 3));
      const cards = fallbackCards.map((card, index) => this.formatCard(card, index, this.data.librarySource ? "library" : cardIds.length ? "assessment_rule" : "tag_match"));
      const firstCard = cards[0] || null;
      const isPendingFirstCard = Boolean(firstCard && isPendingClinicalCard(firstCard));
      const containsPendingCard = cards.some((card) => isPendingClinicalCard(card));
      const shouldUseGuided = pendingGate.allowed && (
        this.data.perfectionismGuidedMode
        || isPendingFirstCard
      );
      const showBanner = pendingGate.allowed && pendingGate.showPreviewBanner && (shouldUseGuided || containsPendingCard);
      const pendingBlocked = !pendingGate.allowed && (this.data.pendingReviewBlocked || hadBlockedCardInResult);

      this.setData({
        ...splitCards(cards),
        expandedCardId: firstCard ? firstCard.id : "",
        perfectionismGuidedMode: Boolean(shouldUseGuided),
        showPendingPreviewBanner: Boolean(showBanner),
        pendingPreviewBannerText: showBanner ? pendingGate.previewBannerText : "",
        pendingReviewBlocked: pendingBlocked,
        pendingReviewBlockedNotice: pendingBlocked ? "该专项练习审校中，敬请期待。" : "",
        guidedTitle: shouldUseGuided ? "内在裁判调音台" : ((firstCard && (firstCard.user_facing_title || firstCard.title)) || this.data.guidedTitle),
        guidedDuration: (isPendingFirstCard && firstCard.duration_minutes) || this.data.guidedDuration || 3,
        loading: false,
      }, () => {
        if (this._disposed || loadId !== this._cardsLoadId) return;
        if (shouldUseGuided) {
          this.loadWorkshopGuideVideo(this.data.activeWorkshop);
          if (this.data.activeWorkshop === "pie") {
            this.refreshPieView();
          }
        }
      });
    } catch (error) {
      if (this._disposed || loadId !== this._cardsLoadId) return;
      this.setData({
        loading: false,
        errorMessage: (this.data.perfectionismGuidedMode || this.data.pendingReviewBlocked) ? "" : "训练卡暂时没有加载成功",
        errorDetail: (this.data.perfectionismGuidedMode || this.data.pendingReviewBlocked) ? "" : (error.message || "请检查网络后再试一次。"),
      });
    }
  },

  formatCard(card, index, recommendationSource) {
    const dose = card.minimum_dose || {};
    const firstStep = (card.steps || [])[0] || "完成一个最容易开始的小动作。";
    const durationShort = card.duration_minutes ? `约 ${card.duration_minutes} 分钟` : "1 次小练习";
    const scenarioText = card.suitable_scene || (card.suitable_for || [])[0] || "适合这次记录中的互动线索";
    return {
      ...card,
      isPrimary: index === 0,
      typeLabel: this.getTypeLabel(card.type),
      tagsText: (card.tags || []).filter(isUserFacingTag).slice(0, 3).join("、"),
      durationText: card.duration_minutes ? `${card.duration_minutes} 分钟` : "1 次小练习",
      stampText: card.duration_minutes ? `约${card.duration_minutes}分钟` : "轻起步",
      scenarioText,
      metaText: `${durationShort}，${scenarioText}`,
      altMetaText: `${recommendationSource === "library" ? "可选" : "备选"}，${durationShort}`,
      altScene: firstSentence(card.purpose),
      todayGoal: card.today_goal || firstStep,
      anchor15s: card.anchor_15s || "",
      ifThen: card.if_then || "",
      hotPhrase: card.hot_phrase || "",
      calmPhrase: card.calm_phrase || "",
      planB: card.plan_b || "",
      ageBandsText: Array.isArray(card.age_bands) ? card.age_bands.join("、") : "",
      theorySource: sanitizeTheorySource(card.theory_source || ""),
      examplePhrase: card.example_phrase || card.example || "",
      beforePrompt: card.before_note_prompt || card.pre_practice_prompt || "",
      afterPrompt: card.after_note_prompt || card.post_practice_prompt || "",
      boundaryNotice: card.boundary_notice || "这张卡只是陪伴练习建议，不替代专业咨询或紧急帮助。",
      doseText: formatDose(dose.suggested_frequency, card.duration_minutes),
      completionText: card.completion_criteria || "完成一个核心步骤，并记录一句练习后的观察。",
      stopText: joinRules(card.stop_rules || card.not_suitable_for || []),
      recommendationSource,
      sourceRecommendationId: `${recommendationSource}:${card.id}`,
      stepsList: (card.steps || []).map((step, stepIndex) => ({
        text: step,
        numberText: `${stepIndex + 1}`,
      })),
      reflectionPrompt: (card.reflection_questions || [])[0] || "练习后可以简单记一句：这次我先做了什么，情绪有没有一点变化？",
      feedbackEvaluation: "",
    };
  },

  getTypeLabel(type) {
    const labels = {
      emotion_awareness: "情绪觉察",
      behavior_substitution: "行为替代",
      cognitive_flexibility: "想法调整",
      nonjudgmental_response: "非评判回应",
    };
    return labels[type] || "陪伴练习";
  },

  choosePractice(event) {
    const detail = event.detail || {};
    const cardId = detail.id || event.currentTarget.dataset.id || "";
    const title = detail.title || event.currentTarget.dataset.title || "这张训练卡";
    const selectedCard = this.data.cards.find((card) => card.id === cardId);
    if (selectedCard) {
      try {
        wx.setStorageSync("safehome:selectedTrainingCard", selectedCard);
      } catch (error) {
        // 忽略本机存储限额异常，继续跳转练习详情
      }
    }
    navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}&card_title=${encodeURIComponent(title)}&diary_id=${encodeURIComponent(this.data.diaryId)}`);
  },

  toggleCardDetails(event) {
    const cardId = event.currentTarget.dataset.id || "";
    this.setData({ expandedCardId: this.data.expandedCardId === cardId ? "" : cardId });
  },

  retryLoadCards() {
    this.loadCards(this.data.tags, this.data.cardIds);
  },

  /* ---------- 孩子学段抽屉与切换 ---------- */
  noop() {},

  openStageDrawer() {
    this.setData({ stageDrawerOpen: true });
  },

  closeStageDrawer() {
    this.setData({ stageDrawerOpen: false });
  },

  openPhraseFlipTool() {
    navigateSafe("/pages/hot-topics/index?tab=phrases");
  },

  applyStageThoughtAndClose() {
    this.applyStageThoughtExample();
    this.setData({ stageDrawerOpen: false });
  },

  selectChildStage(event) {
    const stageId = (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.stage) || "all";
    const profile = saveChildStage(stageId);
    const patch = {
      activeChildStage: profile.id,
      activeStageProfile: profile,
      experimentOptions: profile.microExperiments,
      selectedExperimentId: profile.microExperiments[0].id,
      safeExperimentOptions: profile.safeExperiments,
    };
    if (this.data.selectedSafeExpId !== CUSTOM_SAFE_EXPERIMENT_ID) {
      patch.selectedSafeExpId = profile.safeExperiments[0].id;
      patch.worryText = profile.safeExperiments[0].worry;
      patch.editingExperimentLogId = "";
      patch.afterWorrySet = false;
      patch.afterWorryScore = 0;
      patch.actualText = "";
    }
    if (!this.data.userEditedRefereeThought) {
      patch.refereeThought = profile.refereeThought;
    }
    if (!this.data.userEditedFriendComfort) {
      patch.friendComfortText = profile.friendComfort;
    }
    this.setData(patch);
  },

  applyStageThoughtExample() {
    const profile = this.data.activeStageProfile || getChildStageProfile(this.data.activeChildStage);
    this.setData({
      refereeThought: profile.refereeThought,
      userEditedRefereeThought: false,
      editingThought: false,
    });
  },

  /* ---------- 四套交互微练切换 ---------- */
  toggleGuideStrip() {
    this.setData({ guideStripExpanded: !this.data.guideStripExpanded });
  },

  switchWorkshop(event) {
    const raw = String(event.currentTarget.dataset.workshop || "referee").trim().toLowerCase();
    const workshop = raw === "cooling" ? "up" : raw;
    if (workshop === this.data.activeWorkshop) return;
    this._feedbackReqId = (this._feedbackReqId || 0) + 1;
    this.cleanupTimersAndAudio();
    if (this.data.activeWorkshop === "pie") {
      this.pieCanvasNode = null;
      this.pieCanvasCtx = null;
      this.pieCanvasRect = null;
    }
    this.setData({
      activeWorkshop: workshop,
      guideStripExpanded: false,
      currentGuide: WORKSHOP_GUIDES[workshop] || WORKSHOP_GUIDES.referee,
      currentGuideVideoUrl: "",
      submittingFeedback: false,
      instantFeedbackMode: "",
      qualityCheck: {},
      instantFeedback: {},
    }, () => {
      if (this._disposed) return;
      this.loadWorkshopGuideVideo(workshop);
      if (workshop === "pie") {
        this.refreshPieView();
      }
    });
  },

  /* ---------- 微练 1：内在裁判调音台 ---------- */
  toggleThoughtEditor() {
    if (this.data.editingThought) {
      saveLatestThought(this.data.refereeThought);
      saveRefereeRewrite({
        quote: this.data.refereeThought,
        volume: this.data.refereeVolume,
        reply: this.data.refereeKindReply,
        note: this.data.refereeNote,
      });
      this.schedulePerfectionismSync();
    }
    this.setData({ editingThought: !this.data.editingThought });
  },

  toggleExternalizeThought() {
    const next = !this.data.thoughtExternalized;
    if (next) {
      saveLatestThought(this.data.refereeThought);
    }
    this.setData({
      thoughtExternalized: next,
      editingThought: false,
    });
  },

  toggleRefereeSpeech() {
    if (this._disposed) return;
    if (!this.refereeSpeaker) this.refereeSpeaker = createGentleSpeaker();
    if (this.data.refereeSpeaking) {
      this.refereeSpeaker.stop((state) => {
        if (this._disposed) return;
        this.setData({ refereeSpeaking: state.speaking, refereeSubtitle: state.subtitle });
      });
      return;
    }
    const spokenText = this.data.thoughtExternalized
      ? `听见内在裁判在说：${this.data.refereeThought}。现在把音量慢慢拧低。${this.data.refereeKindReply}`
      : `${this.data.refereeThought}。${this.data.refereeKindReply}`;
    this.refereeSpeaker.play({
      audioUrl: "",
      text: spokenText,
      onStateChange: (state) => {
        if (this._disposed) return;
        this.setData({
          refereeSpeaking: Boolean(state.speaking),
          refereeSubtitle: state.subtitle || "",
        });
      },
    });
  },

  onRefereeThoughtInput(event) {
    this.setData({
      refereeThought: event.detail.value,
      userEditedRefereeThought: true,
    });
  },

  onRefereeVolumeChange(event) {
    const vol = Math.max(0, Math.min(10, Math.round(Number(event.detail.value) || 0)));
    if (vol !== this.data.refereeVolume) vibrateLight();
    this.setData({
      refereeVolume: vol,
      refereeDialDeg: refereeVolumeToDeg(vol),
      refereeKindReply: buildRefereeReply(vol),
    });
    this.schedulePerfectionismSync();
  },

  setRefereeDialValue(event) {
    const vol = Math.max(0, Math.min(10, Math.round(Number(event.currentTarget.dataset.value) || 0)));
    vibrateLight();
    this.setData({
      thoughtExternalized: true,
      refereeVolume: vol,
      refereeDialDeg: refereeVolumeToDeg(vol),
      refereeKindReply: buildRefereeReply(vol),
    });
    this.schedulePerfectionismSync();
  },

  tuneRefereeToThree() {
    vibrateLight();
    this.setData({
      thoughtExternalized: true,
      refereeVolume: 3,
      refereeDialDeg: refereeVolumeToDeg(3),
      refereeKindReply: buildRefereeReply(3),
    });
    this.schedulePerfectionismSync();
  },

  selectExperimentOption(event) {
    const id = event.currentTarget.dataset.id || "";
    if (!id) return;
    this.setData({ selectedExperimentId: id });
  },

  onRefereeNoteInput(event) {
    const patch = { refereeNote: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  /* ---------- 微练 2：自我价值饼图（触摸拉出/推回 + 百分比滑块联动 + 切开 + 两块合并 + 双态对照） ---------- */
  switchPieMode(event) {
    const mode = event.currentTarget.dataset.mode === "ease" ? "ease" : "now";
    if (mode === this.data.pieMode) return;
    const patch = {
      pieMode: mode,
      mergeMode: false,
      mergeSelectedIds: [],
      mergeSelectedMap: {},
      mergeCustomLabel: "",
    };
    if (mode === "ease" && !this.data.easeEdited) {
      // 首次进入“想松动一点”时，从用户当前的“现在的分配”深拷贝起调，不硬套预设标准比例。
      patch.easeSlices = cloneSlices(normalizePieSlices(this.data.nowSlices));
    }
    this.setData(patch, () => this.refreshPieView());
  },

  refreshPieView() {
    const nowBal = describePieBalance(this.data.nowSlices, this.data.pieMode === "now" ? this.data.pulledSliceId : "");
    const effectiveEaseSlices = this.data.easeEdited || this.data.pieMode === "ease"
      ? this.data.easeSlices
      : nowBal.normalized;
    const easeBal = describePieBalance(effectiveEaseSlices, this.data.pieMode === "ease" ? this.data.pulledSliceId : "");
    const activeBal = this.data.pieMode === "ease" ? easeBal : nowBal;
    const pulledExists = activeBal.normalized.some((item) => item.id === this.data.pulledSliceId);
    const pulledId = pulledExists ? this.data.pulledSliceId : "";
    const finalBal = describePieBalance(activeBal.normalized, pulledId);

    this.pieGeoms = computePieAngles(finalBal.normalized);
    this.setData({
      activeSlices: finalBal.normalized,
      easePreviewSlices: easeBal.normalized,
      pulledSliceId: pulledId,
      pulledSliceSummary: finalBal.pulledSummary,
      pieNowSummary: nowBal.compactSummary,
      pieEaseSummary: this.data.easeEdited || this.data.pieMode === "ease"
        ? easeBal.compactSummary
        : "切换后将从当前分配开始微调",
    }, () => {
      this.ensurePieCanvas2D(() => this.drawPieCanvas());
    });
  },

  togglePieEditor(event) {
    const tab = event.currentTarget.dataset.tab === "merge" ? "merge" : "split";
    const closing = this.data.pieEditorOpen && this.data.pieEditorTab === tab;
    this.setData({
      pieEditorOpen: !closing,
      pieEditorTab: tab,
      mergeMode: !closing && tab === "merge",
      mergeSelectedIds: [],
      mergeSelectedMap: {},
      mergeCustomLabel: "",
    });
  },

  closePieEditor() {
    this.setData({
      pieEditorOpen: false,
      mergeMode: false,
      mergeSelectedIds: [],
      mergeSelectedMap: {},
      mergeCustomLabel: "",
    });
  },

  ensurePieCanvas2D(callback) {
    if (this._disposed || this.data.activeWorkshop !== "pie") return;
    if (this.pieCanvasNode && this.pieCanvasCtx && this.pieCanvasRect) {
      if (typeof callback === "function") callback();
      return;
    }
    if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery()
      .in(this)
      .select("#valuePieCanvas")
      .fields({ node: true, size: true, rect: true })
      .exec((res) => {
        if (this._disposed || this.data.activeWorkshop !== "pie") return;
        const entry = res && res[0];
        if (!entry || !entry.node) return;
        const width = Math.max(120, Math.round(entry.width || PIE_CANVAS_SIZE));
        const height = Math.max(120, Math.round(entry.height || PIE_CANVAS_SIZE));
        const dpr = getDevicePixelRatio();
        const canvas = entry.node;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.pieCanvasNode = canvas;
        this.pieCanvasCtx = ctx;
        this.pieCanvasSize = { width, height };
        this.pieCanvasRect = { left: entry.left || 0, top: entry.top || 0, width, height };
        if (typeof callback === "function") callback();
      });
  },

  resolveCanvasTouchPoint(event) {
    const touch = (event && event.touches && event.touches[0])
      || (event && event.changedTouches && event.changedTouches[0]);
    if (!touch) return null;
    if (typeof touch.x === "number" && typeof touch.y === "number") {
      return { x: touch.x, y: touch.y };
    }
    if (this.pieCanvasRect && typeof touch.clientX === "number" && typeof touch.clientY === "number") {
      return {
        x: touch.clientX - this.pieCanvasRect.left,
        y: touch.clientY - this.pieCanvasRect.top,
      };
    }
    this.refreshPieCanvasRect();
    return null;
  },

  onPieTouchStart(event) {
    const pt = this.resolveCanvasTouchPoint(event);
    const slices = this.data.activeSlices || [];
    if (!pt || !slices.length) return;
    const size = Math.min(this.pieCanvasSize.width || PIE_CANVAS_SIZE, this.pieCanvasSize.height || PIE_CANVAS_SIZE);
    const center = size / 2;
    const radius = Math.round(size * (PIE_RADIUS / PIE_CANVAS_SIZE));

    // 优先检测相邻扇区边界线拖动（总和 = 100 守恒）
    const boundaryHit = hitTestPieBoundary(slices, pt.x, pt.y, center, radius, 0.28);
    if (boundaryHit) {
      this.pieDrag = {
        mode: "boundary",
        boundaryIndex: boundaryHit.boundaryIndex,
        center,
        radius,
        moved: false,
      };
      this.drawPieCanvas("", null, boundaryHit.boundaryIndex);
      return;
    }

    if (!this.pieGeoms.length) return;
    const scale = PIE_CANVAS_SIZE / size;
    const hit = hitTestPieSlice(this.pieGeoms, pt.x * scale, pt.y * scale);
    if (!hit) {
      this.pieDrag = null;
      return;
    }
    const baseOffset = this.data.pulledSliceId === hit.id ? 12 : 0;
    this.pieDrag = {
      mode: "slice",
      sliceId: hit.id,
      midAngle: hit.mid,
      startX: pt.x,
      startY: pt.y,
      baseOffset,
      currentOffset: baseOffset,
      moved: false,
    };
  },

  onPieTouchMove(event) {
    if (!this.pieDrag) return;
    const pt = this.resolveCanvasTouchPoint(event);
    if (!pt) return;
    if (this.pieDrag.mode === "boundary") {
      const theta = Math.atan2(pt.y - this.pieDrag.center, pt.x - this.pieDrag.center);
      const isEase = this.data.pieMode === "ease";
      const key = isEase ? "easeSlices" : "nowSlices";
      const prevSlices = this.data[key] || this.data.activeSlices || [];
      const nextSlices = dragPieBoundary(prevSlices, this.pieDrag.boundaryIndex, theta, PIE_MIN_SLICE_PCT);
      const leftIdx = this.pieDrag.boundaryIndex % Math.max(1, nextSlices.length);
      const prevBucket = prevSlices[leftIdx] ? Math.floor(Number(prevSlices[leftIdx].pct) / 5) : -1;
      const nextBucket = nextSlices[leftIdx] ? Math.floor(Number(nextSlices[leftIdx].pct) / 5) : -1;
      if (prevBucket !== nextBucket) vibrateLight();
      this.pieDrag.moved = true;
      this.pieGeoms = computePieAngles(nextSlices);
      const patch = {
        [key]: nextSlices,
        activeSlices: nextSlices,
        pulledSliceId: "",
      };
      if (isEase) {
        patch.easeEdited = true;
        patch.easePreviewSlices = nextSlices;
      } else if (!this.data.easeEdited) {
        patch.easePreviewSlices = nextSlices;
      }
      this.setData(patch, () => {
        this.drawPieCanvas("", null, this.pieDrag ? this.pieDrag.boundaryIndex : -1);
      });
      return;
    }
    const dx = pt.x - this.pieDrag.startX;
    const dy = pt.y - this.pieDrag.startY;
    if (Math.hypot(dx, dy) >= 5) this.pieDrag.moved = true;
    const radialDelta = dx * Math.cos(this.pieDrag.midAngle) + dy * Math.sin(this.pieDrag.midAngle);
    const nextOffset = Math.max(0, Math.min(20, this.pieDrag.baseOffset + radialDelta));
    this.pieDrag.currentOffset = nextOffset;
    this.drawPieCanvas(this.pieDrag.sliceId, nextOffset, -1);
  },

  onPieTouchEnd() {
    if (!this.pieDrag) return;
    const drag = this.pieDrag;
    this.pieDrag = null;
    if (drag.mode === "boundary") {
      this.refreshPieView();
      this.schedulePerfectionismSync();
      return;
    }
    let nextPulledId = this.data.pulledSliceId;
    if (!drag.moved) {
      nextPulledId = this.data.pulledSliceId === drag.sliceId ? "" : drag.sliceId;
    } else {
      nextPulledId = drag.currentOffset >= 8 ? drag.sliceId : "";
    }
    this.setData({ pulledSliceId: nextPulledId }, () => this.refreshPieView());
  },

  drawPieCanvas(dragSliceId = "", dragOffset = null, activeBoundaryIdx = -1) {
    const ctx = this.pieCanvasCtx;
    const slices = this.data.activeSlices || [];
    if (!ctx || !slices.length) return;
    const width = this.pieCanvasSize.width || PIE_CANVAS_SIZE;
    const height = this.pieCanvasSize.height || PIE_CANVAS_SIZE;
    const size = Math.min(width, height);
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.round(size * (PIE_RADIUS / PIE_CANVAS_SIZE));
    const labelRadius = Math.round(radius * 0.62);

    ctx.clearRect(0, 0, width, height);

    let startAngle = -Math.PI / 2;
    slices.forEach((slice, idx) => {
      const sweep = (slice.pct / 100) * Math.PI * 2;
      const endAngle = startAngle + sweep;
      const midAngle = startAngle + sweep / 2;
      const offset = dragSliceId === slice.id && dragOffset !== null
        ? dragOffset
        : this.data.pulledSliceId === slice.id
          ? 12
          : 0;
      const dx = Math.cos(midAngle) * offset;
      const dy = Math.sin(midAngle) * offset;

      ctx.beginPath();
      ctx.moveTo(cx + dx, cy + dy);
      ctx.arc(cx + dx, cy + dy, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = slice.color || PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length];
      ctx.fill();
      ctx.strokeStyle = "#FFFDF9";
      ctx.lineWidth = 2;
      ctx.stroke();

      if (slice.pct >= 10) {
        const lx = cx + dx + Math.cos(midAngle) * labelRadius;
        const ly = cy + dy + Math.sin(midAngle) * labelRadius;
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "500 12px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`${slice.pct}%`, lx, ly);
      }
      startAngle = endAngle;
    });

    // 绘制相邻扇区边界拖动手柄圆点（总和 = 100 守恒拖动提示）
    if (slices.length >= 2) {
      const boundaries = computePieBoundaries(slices);
      boundaries.forEach((b) => {
        const hx = cx + Math.cos(b.angle) * radius;
        const hy = cy + Math.sin(b.angle) * radius;
        const isActive = b.boundaryIndex === activeBoundaryIdx;
        ctx.beginPath();
        ctx.arc(hx, hy, isActive ? 8 : 6, 0, Math.PI * 2);
        ctx.fillStyle = isActive ? "#23666E" : "#FFFDF9";
        ctx.fill();
        ctx.strokeStyle = "#23666E";
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }
  },

  stepPieSlicePercent(event) {
    const id = event.currentTarget.dataset.id;
    const delta = Number(event.currentTarget.dataset.delta) || 0;
    const isEase = this.data.pieMode === "ease";
    const key = isEase ? "easeSlices" : "nowSlices";
    const current = (this.data[key] || []).find((item) => item.id === id);
    if (!current) return;
    vibrateLight();
    const targetPct = Math.max(PIE_MIN_SLICE_PCT, Math.min(95, Number(current.pct) + delta));
    const nextSlices = updatePieSlicePercent(this.data[key] || [], id, targetPct);
    const patch = { [key]: nextSlices };
    if (isEase) patch.easeEdited = true;
    this.setData(patch, () => {
      this.refreshPieView();
      this.schedulePerfectionismSync();
    });
  },

  onPieSliceWeightChange(event) {
    const id = event.currentTarget.dataset.id;
    const targetPct = Math.max(PIE_MIN_SLICE_PCT, Math.min(95, Math.round(Number(event.detail.value) || PIE_MIN_SLICE_PCT)));
    const isEase = this.data.pieMode === "ease";
    const key = isEase ? "easeSlices" : "nowSlices";
    const prev = (this.data[key] || []).find((item) => item.id === id);
    if (prev && Math.floor(Number(prev.pct) / 5) !== Math.floor(targetPct / 5)) {
      vibrateLight();
    }
    const nextSlices = updatePieSlicePercent(this.data[key] || [], id, targetPct);
    const patch = { [key]: nextSlices };
    if (isEase) patch.easeEdited = true;
    this.setData(patch, () => {
      this.refreshPieView();
      this.schedulePerfectionismSync();
    });
  },

  togglePullPieSlice(event) {
    const id = event.currentTarget.dataset.id || "";
    this.setData({ pulledSliceId: this.data.pulledSliceId === id ? "" : id }, () => {
      this.refreshPieView();
    });
  },

  addPieRoleSlice(event) {
    const label = String(event.currentTarget.dataset.role || "").trim();
    this.appendRoleSliceByLabel(label);
  },

  onCustomRoleInput(event) {
    this.setData({ customRoleInput: event.detail.value });
  },

  addCustomPieRole() {
    const label = String(this.data.customRoleInput || "").trim();
    if (!label) {
      wx.showToast({ title: "先写一个角色名称", icon: "none" });
      return;
    }
    if (this.appendRoleSliceByLabel(label)) {
      this.setData({ customRoleInput: "" });
    }
  },

  appendRoleSliceByLabel(label) {
    if (!label) return false;
    const isEase = this.data.pieMode === "ease";
    const key = isEase ? "easeSlices" : "nowSlices";
    const list = normalizePieSlices(this.data[key] || []);
    if (list.length >= 7) {
      wx.showToast({ title: "最多切分 7 块角色，可先合并两块", icon: "none" });
      return false;
    }
    if (list.some((item) => item.label === label)) {
      wx.showToast({ title: "圆盘里已有这一块", icon: "none" });
      return false;
    }
    const next = normalizePieSlices(list.concat({
      id: `role-${Date.now()}-${list.length}`,
      label,
      weight: 10,
      pct: 10,
      color: PIE_SLICE_COLORS[list.length % PIE_SLICE_COLORS.length],
    }));
    const patch = { [key]: next };
    if (isEase) patch.easeEdited = true;
    this.setData(patch, () => {
      this.refreshPieView();
      this.schedulePerfectionismSync();
    });
    return true;
  },

  togglePieMergeMode() {
    const next = !this.data.mergeMode;
    this.setData({
      mergeMode: next,
      mergeSelectedIds: [],
      mergeSelectedMap: {},
      mergeCustomLabel: "",
    });
  },

  toggleMergeSlicePick(event) {
    const id = event.currentTarget.dataset.id || "";
    if (!id) return;
    const selected = (this.data.mergeSelectedIds || []).slice();
    const idx = selected.indexOf(id);
    if (idx >= 0) {
      selected.splice(idx, 1);
    } else if (selected.length < 2) {
      selected.push(id);
    } else {
      selected.shift();
      selected.push(id);
    }
    let suggested = "";
    if (selected.length === 2) {
      const slices = this.data.activeSlices || [];
      const first = slices.find((s) => s.id === selected[0]);
      const second = slices.find((s) => s.id === selected[1]);
      if (first && second) suggested = `${first.label}与${second.label}`;
    }
    this.setData({
      mergeSelectedIds: selected,
      mergeSelectedMap: buildSelectedMap(selected),
      mergeCustomLabel: suggested,
    });
  },

  onMergeLabelInput(event) {
    this.setData({ mergeCustomLabel: event.detail.value });
  },

  confirmMergePieSlices() {
    const selected = this.data.mergeSelectedIds || [];
    if (selected.length !== 2) return;
    const isEase = this.data.pieMode === "ease";
    const key = isEase ? "easeSlices" : "nowSlices";
    const result = mergePieSlices(this.data[key], selected[0], selected[1], this.data.mergeCustomLabel);
    const patch = {
      [key]: result.slices,
      pulledSliceId: result.mergedId,
      pieEditorOpen: false,
      mergeMode: false,
      mergeSelectedIds: [],
      mergeSelectedMap: {},
      mergeCustomLabel: "",
    };
    if (isEase) patch.easeEdited = true;
    this.setData(patch, () => {
      this.refreshPieView();
      this.schedulePerfectionismSync();
      wx.showToast({ title: "已合并为一块", icon: "none" });
    });
  },

  onPieNoteInput(event) {
    const patch = { pieNote: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  /* ---------- 微练 3：微瑕小实验 ---------- */
  selectSafeExperiment(event) {
    const id = event.currentTarget.dataset.id || "";
    if (id === this.data.selectedSafeExpId) return;
    const options = Array.isArray(this.data.safeExperimentOptions) && this.data.safeExperimentOptions.length
      ? this.data.safeExperimentOptions
      : SAFE_EXPERIMENT_OPTIONS;
    const matched = options.find((item) => item.id === id);
    if (!matched && id !== CUSTOM_SAFE_EXPERIMENT_ID) return;
    const isDefaultWorry = [...options, ...SAFE_EXPERIMENT_OPTIONS]
      .some((item) => item.worry === this.data.worryText);
    this.setData({
      selectedSafeExpId: id,
      worryText: matched ? matched.worry : (isDefaultWorry ? "" : this.data.worryText),
      editingExperimentLogId: "",
      afterWorrySet: false,
      afterWorryScore: 0,
      actualText: "",
      instantFeedbackMode: "",
    });
  },

  onCustomSafeExpLabelInput(event) {
    this.setData({ customSafeExpLabel: event.detail.value, instantFeedbackMode: "" });
  },

  editExperimentLogActual(event) {
    if (this.data.submittingFeedback) return;
    const record = filterExperimentLogs(loadPracticeLogs(), 10)
      .find((item) => item.id === event.currentTarget.dataset.id);
    if (!record) return;
    this.selectChildStage({ currentTarget: { dataset: { stage: record.childStage || "all" } } });
    this.setData({
      editingExperimentLogId: record.id,
      selectedSafeExpId: record.isCustomExperiment ? CUSTOM_SAFE_EXPERIMENT_ID : record.experimentId,
      customSafeExpLabel: record.isCustomExperiment ? record.title : "",
      worryScore: record.worryScore,
      worryText: record.worryText || "",
      afterWorrySet: Boolean(record.afterWorrySet),
      afterWorryScore: record.afterWorryScore || 0,
      actualText: record.actualText || "",
      instantFeedbackMode: "",
    }, () => {
      wx.pageScrollTo({ selector: "#safe-experiment-form", duration: 0 });
    });
  },

  onWorryScoreChange(event) {
    this.setData({ worryScore: Number(event.detail.value) });
  },

  onAfterWorryScoreChange(event) {
    this.setData({ afterWorryScore: Number(event.detail.value), afterWorrySet: true });
  },

  onWorryTextInput(event) {
    const patch = { worryText: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  onActualTextInput(event) {
    const patch = { actualText: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  /* ---------- 微练 4：先降温再书写 ---------- */
  onUpTempChange(event) {
    const val = Number(event.detail.value);
    const shouldGround = val >= 8;
    if (shouldGround) {
      this.stopBreathTimer();
    } else {
      this.stopGroundingTimer();
    }
    this.setData({
      upTemp: val,
      groundingActive: shouldGround,
      groundingLeft: shouldGround ? 60 : this.data.groundingLeft,
    });
  },

  stopGroundingTimer() {
    if (this.groundingTimer) {
      clearInterval(this.groundingTimer);
      this.groundingTimer = null;
    }
    if (!this._disposed && this.data.groundingRunning) {
      this.setData({ groundingRunning: false });
    }
  },

  toggleGroundingTimer() {
    if (this.data.groundingRunning) {
      this.stopGroundingTimer();
      return;
    }
    const startSec = this.data.groundingLeft <= 0 ? 60 : this.data.groundingLeft;
    this.setData({ groundingRunning: true, groundingLeft: startSec });
    this.groundingTimer = setInterval(() => {
      if (this._disposed) {
        clearInterval(this.groundingTimer);
        this.groundingTimer = null;
        return;
      }
      const next = this.data.groundingLeft - 1;
      if (next <= 0) {
        this.stopGroundingTimer();
        this.setData({ groundingLeft: 0 });
        return;
      }
      this.setData({ groundingLeft: next });
    }, 1000);
  },

  dismissGroundingPause() {
    this.stopGroundingTimer();
    this.setData({ groundingActive: false });
  },

  toggleBodyPart(event) {
    const part = event.currentTarget.dataset.part || "";
    if (!part) return;
    const current = this.data.selectedBodyParts || [];
    const next = current.includes(part)
      ? current.filter((item) => item !== part)
      : current.concat(part);
    this.setData({
      selectedBodyParts: next,
      selectedBodyMap: buildSelectedMap(next),
    });
  },

  stopBreathTimer() {
    if (this.breathTimer) {
      clearInterval(this.breathTimer);
      this.breathTimer = null;
    }
    if (!this._disposed && this.data.breathRunning) {
      this.setData({ breathRunning: false, breathPhaseKind: "" });
    }
  },

  toggleBreathCountdown() {
    if (this.data.breathRunning) {
      this.stopBreathTimer();
      return;
    }
    const startSec = this.data.breathLeft <= 0 ? 30 : this.data.breathLeft;
    this.setData({
      breathRunning: true,
      breathLeft: startSec,
      breathPhaseKind: "inhale",
      breathPhaseText: "慢慢吸气（4 秒）",
    });
    this.breathTimer = setInterval(() => {
      if (this._disposed) {
        clearInterval(this.breathTimer);
        this.breathTimer = null;
        return;
      }
      const next = this.data.breathLeft - 1;
      if (next <= 0) {
        this.stopBreathTimer();
        this.setData({ breathLeft: 0, breathPhaseKind: "", breathPhaseText: "已完成 30 秒呼吸" });
        return;
      }
      const elapsed = 30 - next;
      const cycle = elapsed % 10;
      const isInhale = cycle < 4;
      this.setData({
        breathLeft: next,
        breathPhaseKind: isInhale ? "inhale" : "exhale",
        breathPhaseText: isInhale ? "慢慢吸气（4 秒）" : "拉长呼气（6 秒）",
      });
    }, 1000);
  },

  onFriendComfortInput(event) {
    this.setData({
      friendComfortText: event.detail.value,
      userEditedFriendComfort: true,
    });
  },

  flipComfortToSelf() {
    if (this.flipTimer) clearTimeout(this.flipTimer);
    const parts = this.data.selectedBodyParts || [];
    const autoNotice = parts.length
      ? `此刻情绪在 ${this.data.upTemp} 分，${parts.join("、")}，我确实觉得不好受。`
      : `此刻情绪在 ${this.data.upTemp} 分，我心里确实绷得很紧。`;
    this.setData({
      flippedToSelf: true,
      flipTransitioning: true,
      selfNoticeText: this.data.selfNoticeText || autoNotice,
      selfKindText: flipFriendToSelf(this.data.friendComfortText),
    });
    this.flipTimer = setTimeout(() => {
      this.flipTimer = null;
      if (this._disposed) return;
      this.setData({ flipTransitioning: false });
    }, 180);
  },

  onSelfNoticeInput(event) {
    const patch = { selfNoticeText: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  onSelfCommonInput(event) {
    this.setData({ selfCommonText: event.detail.value });
  },

  onSelfKindInput(event) {
    const patch = { selfKindText: event.detail.value };
    if (this.data.instantFeedbackMode === "quality") patch.instantFeedbackMode = "";
    this.setData(patch);
  },

  /* ---------- 统一写后温柔质检与三段式实时反馈（优先后端 rules API + 本地兜底） ---------- */
  dismissQualityPrompt() {
    this.setData({ instantFeedbackMode: "" });
  },

  submitForcePractice() {
    this.completePerfectionismPractice(true);
  },

  buildWorkshopSubmissionPayload() {
    const mode = this.data.activeWorkshop;
    const stageProfile = this.data.activeStageProfile || getChildStageProfile(this.data.activeChildStage);
    const stageScene = `养育完美主义（${stageProfile.label}）`;
    if (mode === "referee") {
      const chosen = (this.data.experimentOptions || []).find((item) => item.id === this.data.selectedExperimentId)
        || (stageProfile.microExperiments && stageProfile.microExperiments[0])
        || MICRO_EXPERIMENT_OPTIONS[0];
      const text = String(this.data.refereeNote || "").trim() || this.data.refereeThought;
      return {
        text,
        hasUserFreeText: Boolean(String(this.data.refereeNote || "").trim()),
        scene: stageScene,
        intensity: this.data.refereeVolume,
        thought: this.data.refereeThought,
        behavior: chosen.label,
        saveLocal: () => {
          saveLatestThought(this.data.refereeThought);
          saveRefereeRewrite({
            quote: this.data.refereeThought,
            volume: this.data.refereeVolume,
            reply: this.data.refereeKindReply,
            note: this.data.refereeNote,
          });
          appendPracticeLog({
            title: chosen.label,
            body: `${chosen.worry} 音量从 ${this.data.refereeInitialVolume} 调到 ${this.data.refereeVolume}。`,
            thought: this.data.refereeThought,
            volumeFrom: this.data.refereeInitialVolume,
            volumeTo: this.data.refereeVolume,
          });
        },
      };
    }
    if (mode === "pie") {
      const slices = this.data.activeSlices || [];
      const summary = slices.map((s) => `${s.label} ${s.pct}%`).join("、");
      const text = String(this.data.pieNote || "").trim() || summary;
      return {
        text,
        hasUserFreeText: Boolean(String(this.data.pieNote || "").trim()),
        scene: stageScene,
        intensity: 5,
        thought: summary,
        behavior: this.data.pieMode === "ease" ? "想松动一点" : "现在的分配",
        saveLocal: () => {
          const snapshots = savePieSnapshot({
            modeLabel: this.data.pieMode === "ease" ? "想松动一点" : "现在的分配",
            summary,
            note: this.data.pieNote,
          });
          appendPracticeLog({
            title: `自我价值饼图（${this.data.pieMode === "ease" ? "想松动一点" : "现在的分配"}）`,
            body: this.data.pieNote || summary,
          });
          this.setData({ pieSnapshots: snapshots });
        },
      };
    }
    if (mode === "experiment") {
      const expPool = Array.isArray(this.data.safeExperimentOptions) && this.data.safeExperimentOptions.length
        ? this.data.safeExperimentOptions
        : SAFE_EXPERIMENT_OPTIONS;
      const isCustomExperiment = this.data.selectedSafeExpId === CUSTOM_SAFE_EXPERIMENT_ID;
      const chosen = isCustomExperiment
        ? { id: CUSTOM_SAFE_EXPERIMENT_ID, label: String(this.data.customSafeExpLabel || "").trim() }
        : (expPool.find((item) => item.id === this.data.selectedSafeExpId) || expPool[0]);
      if (!chosen.label) return null;
      const entry = {
        kind: "experiment",
        experimentId: chosen.id,
        childStage: this.data.activeChildStage,
        title: chosen.label,
        isCustomExperiment,
        worryScore: this.data.worryScore,
        afterWorrySet: this.data.afterWorrySet,
        afterWorryScore: this.data.afterWorryScore,
        worryText: this.data.worryText,
        actualText: this.data.actualText,
      };
      const editingId = this.data.editingExperimentLogId;
      const text = [isCustomExperiment ? chosen.label : "", entry.worryText, entry.actualText]
        .map((value) => String(value || "").trim()).filter(Boolean).join(" ");
      return {
        text: text || chosen.label,
        hasUserFreeText: Boolean(text),
        scene: stageScene,
        intensity: this.data.afterWorrySet ? this.data.afterWorryScore : this.data.worryScore,
        thought: this.data.worryText,
        behavior: this.data.actualText || chosen.label,
        saveLocal: () => {
          const record = editingId ? saveExperimentLogActual(editingId, entry) : appendPracticeLog(entry);
          if (!record) {
            wx.showToast({ title: "这条记录已不在近期记录中，请重新选择", icon: "none" });
            return false;
          }
          this.setData({
            recentExperimentLogs: filterExperimentLogs(loadPracticeLogs()),
            editingExperimentLogId: "",
          });
        },
      };
    }
    const parts = (this.data.selectedBodyParts || []).join("、");
    if (this.data.groundingActive) {
      const groundingSummary = `情绪到 ${this.data.upTemp}/10${parts ? `（${parts}）` : ""}，先完成 1 分钟着陆降温。`;
      return {
        text: groundingSummary,
        hasUserFreeText: false,
        scene: stageScene,
        intensity: this.data.upTemp,
        thought: groundingSummary,
        behavior: "先着陆降温 1 分钟",
        saveLocal: () => {
          saveCoolDownNote({
            temp: this.data.upTemp,
            body_parts: this.data.selectedBodyParts || [],
            friend_text: "",
            self_notice: groundingSummary,
            self_common: "",
            self_kind: "先照顾身体稳下来，再慢慢处理后面的事。",
            note: "1 分钟着陆降温",
          });
          appendPracticeLog({
            title: "先着陆降温 1 分钟",
            body: groundingSummary,
          });
        },
      };
    }
    const text = [this.data.selfNoticeText, this.data.selfKindText, this.data.friendComfortText]
      .map((s) => String(s || "").trim())
      .filter(Boolean)
      .join(" ");
    return {
      text,
      hasUserFreeText: Boolean(String(this.data.selfNoticeText || "").trim() || String(this.data.selfKindText || "").trim()),
      scene: "养育完美主义",
      intensity: this.data.upTemp,
      thought: this.data.selfNoticeText,
      behavior: this.data.selfKindText || this.data.friendComfortText,
      saveLocal: () => {
        saveCoolDownNote({
          temp: this.data.upTemp,
          body_parts: this.data.selectedBodyParts || [],
          friend_text: this.data.friendComfortText,
          self_notice: this.data.selfNoticeText,
          self_common: this.data.selfCommonText,
          self_kind: this.data.selfKindText || this.data.friendComfortText,
        });
        appendPracticeLog({
          title: "先降温，再对自己说",
          body: `温度 ${this.data.upTemp}/10${parts ? `（${parts}）` : ""}。对自己说：${this.data.selfKindText || this.data.friendComfortText}`,
        });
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
      wx.showToast({ title: "请先写一件安全低后果小事", icon: "none" });
      return;
    }
    this.setData({ submittingFeedback: true });

    try {
      const review = await requestWritingFeedback(api, {
        kind: `pp_${workshop}`,
        text: payload.text,
        scene: payload.scene,
        intensity: payload.intensity,
        thought: payload.thought,
        behavior: payload.behavior,
      });
      if (this._disposed || reqId !== this._feedbackReqId || this.data.activeWorkshop !== workshop || !isCurrentAuthSession(session)) return;

      if (review.crisisIntercept && review.safetyGuidance) {
        this.setData({
          instantFeedbackMode: "crisis",
          crisisGuidance: review.safetyGuidance,
          feedbackBoundaryNote: review.boundaryNote,
        });
        return;
      }

      if (!force && payload.hasUserFreeText && review.qualityCheck && review.qualityCheck.needsDetail) {
        this.setData({
          instantFeedbackMode: "quality",
          qualityCheck: review.qualityCheck,
        });
        return;
      }

      if (payload.saveLocal() === false) return;
      this.schedulePerfectionismSync();
      this.setData({
        instantFeedbackMode: "feedback",
        instantFeedback: review.feedback,
        feedbackBoundaryNote: review.boundaryNote,
      });
      wx.showToast({ title: "已记下这次尝试", icon: "none" });
    } catch (error) {
      if (!this._disposed && reqId === this._feedbackReqId && this.data.activeWorkshop === workshop) {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: (error && error.message) || "回应暂时未能生成，请稍后再试", icon: "none" });
        }
      }
    } finally {
      if (!this._disposed && reqId === this._feedbackReqId) {
        this.setData({ submittingFeedback: false });
      }
    }
  },

  goReviewPage() {
    navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=review");
  },

  goDiary() {
    navigateSafe("/pages/diary-form/index");
  },

  async submitTrainingFeedback(event) {
    const cardId = event.currentTarget.dataset.id || "";
    const evaluation = event.detail.evaluation;
    const card = this.data.cards.find((item) => item.id === cardId);
    if (!card || this.data.feedbackEvaluationSaving || this._disposed) return;
    this.setData({ feedbackEvaluationSaving: true });
    try {
      await api.createFeedbackLedgerEntry({
        source_type: "training_recommendation",
        source_id: cardId,
        content_version: card.version || card.sourceRecommendationId || cardId,
        evaluation,
        idempotency_key: `training:${cardId}:${Date.now()}`,
      });
      if (this._disposed) return;
      let cards = this.data.cards.map((item) => ({
        ...item,
        feedbackEvaluation: item.id === cardId ? evaluation : item.feedbackEvaluation,
      }));
      let expandedCardId = this.data.expandedCardId;
      if (["does_not_match", "uncomfortable"].includes(evaluation) && cards.length > 1 && cards[0].id === cardId) {
        cards = [...cards.slice(1), cards[0]].map((item, index) => ({ ...item, isPrimary: index === 0 }));
        if (expandedCardId === cardId) expandedCardId = cards[0].id;
      }
      this.setData({ ...splitCards(cards), expandedCardId });
      wx.showToast({
        title: evaluation === "uncomfortable" ? "已停止优先推荐并等待人工复核" : "已记录你的核对",
        icon: "none",
      });
    } catch (error) {
      if (!this._disposed) {
        wx.showToast({ title: error.message || "暂时没能保存", icon: "none" });
      }
    } finally {
      if (!this._disposed) {
        this.setData({ feedbackEvaluationSaving: false });
      }
    }
  },
});
