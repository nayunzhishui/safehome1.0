// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTherapeuticAssessmentStepPageConfig } = require("../../utils/therapeuticAssessmentParticipantFlow");
const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { formatLocalDateParts } = require("../../../../utils/chart");
const {
  STORAGE_KEYS,
  scopedStorageKey,
  SELF_CHECK_GRID_META,
  SELF_CHECK_TILES,
  CHILD_STAGE_OPTIONS,
  getChildStageProfile,
  loadChildStage,
  saveChildStage,
  getPerfectionismTopicReleaseState,
  loadSelfCheckSelection,
  saveSelfCheckSelection,
  pullPerfectionismCloudState,
  patchPerfectionismCloudFields,
} = require("../../../../utils/perfectionismFlow");
const { getGridRelatedCards } = require("../../../../utils/perfectionismWorkshops");
const { getPageGuide, evaluateWritingAndBuildFeedback } = require("../../../../utils/companionGuides");
const safetyState = require("../../../../utils/safetyState");

const baseConfig = createTherapeuticAssessmentStepPageConfig("issue");
const api = createSafeHomeApi();
const MAX_SELF_CHECK_HISTORY = 30;

const TILE_BY_ID = {};
const TILE_BY_NUM = {};
const TILE_BY_TITLE = {};
SELF_CHECK_TILES.forEach((tile, index) => {
  TILE_BY_ID[tile.id] = tile;
  TILE_BY_NUM[String(index + 1)] = tile;
  TILE_BY_TITLE[tile.title] = tile;
});

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (_err) {
    // ignore
  }
}

function resolveTileId(token) {
  const clean = String(token || "").trim();
  if (!clean) return "";
  if (TILE_BY_ID[clean]) return TILE_BY_ID[clean].id;
  if (TILE_BY_NUM[clean]) return TILE_BY_NUM[clean].id;
  if (TILE_BY_TITLE[clean]) return TILE_BY_TITLE[clean].id;
  return "";
}

function normalizeSelectedTileIds(raw) {
  const idSet = new Set();
  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      const id = resolveTileId(item);
      if (id) idSet.add(id);
    });
  } else if (raw && typeof raw === "object") {
    Object.keys(raw).forEach((key) => {
      if (raw[key] === true) {
        const id = resolveTileId(key);
        if (id) idSet.add(id);
      }
    });
  }
  return SELF_CHECK_TILES.filter((tile) => idSet.has(tile.id)).map((tile) => tile.id);
}

function sameIdList(a, b) {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  return listA.length === listB.length && listA.every((id, index) => id === listB[index]);
}

function buildSelfCheckGrid(selectedIds) {
  const set = new Set(normalizeSelectedTileIds(selectedIds));
  const grid = {};
  SELF_CHECK_TILES.forEach((tile, index) => {
    grid[String(index + 1)] = set.has(tile.id);
  });
  return grid;
}

function localDateIsoFrom(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const raw = String(value || "").trim();
  if (!raw) return "";
  const parts = formatLocalDateParts(raw);
  if (parts && parts.ym && parts.dayNum && parts.dayNum !== "--") {
    return `${parts.ym}-${parts.dayNum}`;
  }
  const matched = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return matched ? matched[1] : "";
}

function formatMonthDayZh(savedAt, dateIso) {
  const src = String(savedAt || dateIso || "").trim();
  if (src) {
    const parts = formatLocalDateParts(src);
    if (parts && parts.ym && parts.dayNum && parts.dayNum !== "--") {
      const month = Number(parts.ym.split("-")[1]);
      const day = Number(parts.dayNum);
      if (Number.isFinite(month) && Number.isFinite(day)) {
        return `${month}月${day}日`;
      }
    }
  }
  const matched = String(dateIso || "").match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (matched) return `${Number(matched[1])}月${Number(matched[2])}日`;
  return "上次";
}

function entrySortStamp(entry) {
  const savedAt = String((entry && entry.saved_at) || "").trim();
  const parsed = savedAt ? Date.parse(savedAt) : NaN;
  if (Number.isFinite(parsed)) return parsed;
  const dateIso = String((entry && entry.date_iso) || "").trim();
  const parsedDate = dateIso ? Date.parse(`${dateIso}T00:00:00Z`) : NaN;
  return Number.isFinite(parsedDate) ? parsedDate : 0;
}

function normalizeHistoryEntry(raw, fallbackIndex = 0) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const selectedIds = normalizeSelectedTileIds(raw);
    return {
      id: `sc-legacy-${fallbackIndex}`,
      selected_ids: selectedIds,
      grid: buildSelfCheckGrid(selectedIds),
      stage: "all",
      saved_at: "",
      date_iso: "",
    };
  }
  if (typeof raw !== "object") return null;
  const hasExplicitList = Array.isArray(raw.selected_ids)
    || Array.isArray(raw.selectedIds)
    || Array.isArray(raw.tiles)
    || Array.isArray(raw.checked);
  const hasGrid = raw.grid && typeof raw.grid === "object" && !Array.isArray(raw.grid);
  const savedAt = String(raw.saved_at || raw.savedAt || raw.created_at || raw.updated_at || "").trim();
  const dateIso = String(raw.date_iso || raw.dateIso || raw.date || "").trim() || localDateIsoFrom(savedAt);
  const rawId = String(raw.id || "").trim();
  if (!hasExplicitList && !hasGrid && !savedAt && !dateIso && !rawId) {
    const directIds = normalizeSelectedTileIds(raw);
    if (!directIds.length) return null;
    return {
      id: `sc-grid-${fallbackIndex}`,
      selected_ids: directIds,
      grid: buildSelfCheckGrid(directIds),
      stage: "all",
      saved_at: "",
      date_iso: "",
    };
  }
  const listSource = Array.isArray(raw.selected_ids)
    ? raw.selected_ids
    : (Array.isArray(raw.selectedIds)
      ? raw.selectedIds
      : (Array.isArray(raw.tiles)
        ? raw.tiles
        : (Array.isArray(raw.checked) ? raw.checked : null)));
  const selectedIds = listSource
    ? normalizeSelectedTileIds(listSource)
    : (hasGrid ? normalizeSelectedTileIds(raw.grid) : normalizeSelectedTileIds(raw));
  const stage = String(raw.stage || "all").trim() || "all";
  const id = rawId || `sc-${savedAt || dateIso || fallbackIndex}`;
  return {
    id,
    selected_ids: selectedIds,
    grid: buildSelfCheckGrid(selectedIds),
    stage,
    saved_at: savedAt,
    date_iso: dateIso,
  };
}

function mergeSelfCheckHistory(localList = [], remoteList = []) {
  const byId = new Map();
  const order = [];
  const pushList = (list, prefix) => {
    (Array.isArray(list) ? list : []).forEach((item, index) => {
      const normalized = normalizeHistoryEntry(item, `${prefix}-${index}`);
      if (!normalized) return;
      if (!byId.has(normalized.id)) {
        order.push(normalized.id);
        byId.set(normalized.id, normalized);
      } else {
        const prev = byId.get(normalized.id);
        if (entrySortStamp(normalized) >= entrySortStamp(prev)) {
          byId.set(normalized.id, normalized);
        }
      }
    });
  };
  pushList(remoteList, "r");
  pushList(localList, "l");
  const merged = order.map((id, idx) => ({ item: byId.get(id), idx }));
  merged.sort((a, b) => {
    const diff = entrySortStamp(a.item) - entrySortStamp(b.item);
    if (diff !== 0) return diff;
    const da = String(a.item.date_iso || "");
    const db = String(b.item.date_iso || "");
    if (da !== db) return da < db ? -1 : 1;
    return a.idx - b.idx;
  });
  return merged.map((entry) => entry.item).slice(-MAX_SELF_CHECK_HISTORY);
}

function readLocalSelfCheckHistory() {
  try {
    if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") return [];
    const raw = wx.getStorageSync(scopedStorageKey(STORAGE_KEYS.selfCheckHistory));
    return mergeSelfCheckHistory(Array.isArray(raw) ? raw : [], []);
  } catch (_err) {
    return [];
  }
}

function writeLocalSelfCheckHistory(list) {
  const normalized = mergeSelfCheckHistory(Array.isArray(list) ? list : [], []);
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
      wx.setStorageSync(scopedStorageKey(STORAGE_KEYS.selfCheckHistory), normalized);
    }
  } catch (_err) {
    // ignore storage errors
  }
  return normalized;
}

function emptySelfCheckDiff() {
  return {
    hasHistory: false,
    hasDiff: false,
    singleSnapshotHint: "",
    baselineLabel: "",
    comparisonCue: "",
    easedTitles: [],
    newTitles: [],
    steadyTitles: [],
  };
}

function computeSelfCheckDiff(history, currentIds) {
  const ordered = mergeSelfCheckHistory(history, []);
  if (!ordered.length) return emptySelfCheckDiff();
  const current = normalizeSelectedTileIds(currentIds);
  const latest = ordered[ordered.length - 1];
  let baseline = latest;
  let target = current;
  if (sameIdList(current, latest.selected_ids)) {
    if (ordered.length < 2) {
      const dateText = formatMonthDayZh(latest.saved_at, latest.date_iso);
      return {
        hasHistory: true,
        hasDiff: false,
        singleSnapshotHint: `已记录 ${dateText} 自查，下次再来勾选时会对照变化`,
        baselineLabel: dateText,
        comparisonCue: "",
        easedTitles: [],
        newTitles: [],
        steadyTitles: [],
      };
    }
    baseline = ordered[ordered.length - 2];
    target = latest.selected_ids;
  }
  const baseSet = new Set(baseline.selected_ids);
  const targetSet = new Set(target);
  const easedTitles = [];
  const newTitles = [];
  const steadyTitles = [];
  SELF_CHECK_TILES.forEach((tile) => {
    const inBase = baseSet.has(tile.id);
    const inTarget = targetSet.has(tile.id);
    if (inBase && !inTarget) easedTitles.push(tile.title);
    else if (!inBase && inTarget) newTitles.push(tile.title);
    else if (inBase && inTarget) steadyTitles.push(tile.title);
  });
  const baselineLabel = formatMonthDayZh(baseline.saved_at, baseline.date_iso);
  const hasAnyGroup = Boolean(easedTitles.length || newTitles.length || steadyTitles.length);
  if (!hasAnyGroup) {
    return {
      hasHistory: true,
      hasDiff: false,
      singleSnapshotHint: `已记录 ${baselineLabel} 自查，下次再来勾选时会对照变化`,
      baselineLabel,
      comparisonCue: "",
      easedTitles: [],
      newTitles: [],
      steadyTitles: [],
    };
  }
  return {
    hasHistory: true,
    hasDiff: true,
    singleSnapshotHint: "",
    baselineLabel,
    comparisonCue: `对照 ${baselineLabel} 留痕`,
    easedTitles,
    newTitles,
    steadyTitles,
  };
}

function decorateTiles(selectedIds) {
  const set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return SELF_CHECK_TILES.map((item) => ({
    ...item,
    selected: set.has(item.id),
  }));
}

function collectSelectedTiles(selectedIds) {
  const set = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  return SELF_CHECK_TILES.filter((item) => set.has(item.id));
}

Page({
  ...baseConfig,
  data: {
    ...baseConfig.data,
    selfCheckMode: false,
    gridMeta: SELF_CHECK_GRID_META,
    childStageOptions: CHILD_STAGE_OPTIONS,
    activeChildStage: "all",
    activeStageProfile: getChildStageProfile("all"),
    stagePickerOpen: false,
    guideTipOpen: false,
    exampleOpen: false,
    showPendingPreviewBanner: false,
    pendingPreviewBannerText: "",
    selfCheckTiles: decorateTiles([]),
    selectedSelfCheckIds: [],
    selectedSelfCheckCount: 0,
    selectedSelfCheckTiles: [],
    selfCheckHistory: [],
    selfCheckDiff: emptySelfCheckDiff(),
    gridRelatedCards: [],
    selfCheckGuide: getPageGuide("ta_issue_self_check"),
    issueGuide: getPageGuide("ta_issue"),
    instantFeedbackMode: "",
    crisisGuidance: {},
    qualityCheck: {},
    instantFeedback: {},
    qualityBypassed: false,
  },

  onLoad(options = {}) {
    this._disposed = false;
    this._selfCheckTouched = false;
    this.syncUiTheme();
    const topicRelease = getPerfectionismTopicReleaseState();
    const isGridEnabledInProd = SELF_CHECK_GRID_META.enabledForProduction === true;

    if (options.mode === "self_check") {
      if (!isGridEnabledInProd && !topicRelease.allowed) {
        this.setData({
          selfCheckMode: false,
          showPendingPreviewBanner: false,
          pendingPreviewBannerText: "",
          prefillNotice: "这份九宫格自查正在审校中，敬请期待。已为你切换为常规问题整理。",
        });
        if (typeof wx.setNavigationBarTitle === "function") {
          wx.setNavigationBarTitle({ title: "我的议题" });
        }
        return baseConfig.onLoad.call(this, { ...options, mode: "" });
      }

      const selectedIds = normalizeSelectedTileIds(loadSelfCheckSelection());
      const localHistory = readLocalSelfCheckHistory();
      const stageId = options.stage ? saveChildStage(options.stage).id : loadChildStage();
      this._selfCheckSession = captureAuthSession();
      this.setData({
        selfCheckMode: true,
        activeChildStage: stageId,
        activeStageProfile: getChildStageProfile(stageId),
        stagePickerOpen: false,
        guideTipOpen: false,
        showPendingPreviewBanner: false,
        pendingPreviewBannerText: "",
        loading: false,
        selectedSelfCheckIds: selectedIds,
        selectedSelfCheckCount: selectedIds.length,
        selectedSelfCheckTiles: collectSelectedTiles(selectedIds),
        selfCheckHistory: localHistory,
        selfCheckDiff: computeSelfCheckDiff(localHistory, selectedIds),
        gridRelatedCards: getGridRelatedCards(selectedIds),
        selfCheckTiles: decorateTiles(selectedIds),
      });
      if (typeof wx.setNavigationBarTitle === "function") {
        wx.setNavigationBarTitle({ title: "2 分钟自查" });
      }
      if (isLoggedIn()) {
        this.syncSelfCheckHistoryFromCloud();
      }
      return;
    }

    this.setData({
      selfCheckMode: false,
      showPendingPreviewBanner: false,
      pendingPreviewBannerText: "",
    });
    if (typeof wx.setNavigationBarTitle === "function") {
      wx.setNavigationBarTitle({ title: "我的议题" });
    }
    return baseConfig.onLoad.call(this, options);
  },

  onShow() {
    if (this.data.selfCheckMode) {
      this.syncUiTheme();
      if (this._selfCheckSession && !isCurrentAuthSession(this._selfCheckSession)) {
        this._selfCheckSession = captureAuthSession();
        this._selfCheckTouched = false;
        const selectedIds = normalizeSelectedTileIds(loadSelfCheckSelection());
        const localHistory = readLocalSelfCheckHistory();
        this.setData({
          selectedSelfCheckIds: selectedIds,
          selectedSelfCheckCount: selectedIds.length,
          selectedSelfCheckTiles: collectSelectedTiles(selectedIds),
          selfCheckHistory: localHistory,
          selfCheckDiff: computeSelfCheckDiff(localHistory, selectedIds),
          gridRelatedCards: getGridRelatedCards(selectedIds),
          selfCheckTiles: decorateTiles(selectedIds),
        });
        if (isLoggedIn()) {
          this.syncSelfCheckHistoryFromCloud();
        }
      }
      return;
    }
    if (typeof baseConfig.onShow === "function") {
      return baseConfig.onShow.call(this);
    }
  },

  onUnload() {
    this._disposed = true;
    this._selfCheckSyncReqId = (this._selfCheckSyncReqId || 0) + 1;
    if (typeof baseConfig.onUnload === "function") {
      return baseConfig.onUnload.call(this);
    }
  },

  syncSelfCheckHistoryFromCloud() {
    if (!isLoggedIn() || this._disposed) return Promise.resolve();
    const session = captureAuthSession();
    const reqId = this._selfCheckSyncReqId = (this._selfCheckSyncReqId || 0) + 1;
    return Promise.resolve(pullPerfectionismCloudState(api))
      .then((pulled) => {
        if (this._disposed || reqId !== this._selfCheckSyncReqId || !isCurrentAuthSession(session) || !this.data.selfCheckMode) {
          return;
        }
        const remoteState = pulled && pulled.state && typeof pulled.state === "object" ? pulled.state : null;
        if (!remoteState) return;
        const remoteHistory = Array.isArray(remoteState.self_check_history) ? remoteState.self_check_history : [];
        const mergedHistory = writeLocalSelfCheckHistory(
          mergeSelfCheckHistory(readLocalSelfCheckHistory(), remoteHistory),
        );
        let activeIds = normalizeSelectedTileIds(this.data.selectedSelfCheckIds);
        const patch = {
          selfCheckHistory: mergedHistory,
        };
        if (!this._selfCheckTouched && !activeIds.length && remoteState.self_check_grid && typeof remoteState.self_check_grid === "object") {
          const remoteGridIds = normalizeSelectedTileIds(remoteState.self_check_grid);
          if (remoteGridIds.length) {
            activeIds = remoteGridIds;
            patch.selectedSelfCheckIds = remoteGridIds;
            patch.selectedSelfCheckCount = remoteGridIds.length;
            patch.selectedSelfCheckTiles = collectSelectedTiles(remoteGridIds);
            patch.gridRelatedCards = getGridRelatedCards(remoteGridIds);
            patch.selfCheckTiles = decorateTiles(remoteGridIds);
          }
        }
        patch.selfCheckDiff = computeSelfCheckDiff(mergedHistory, activeIds);
        this.setData(patch);
      })
      .catch(() => {});
  },

  toggleStagePicker() {
    vibrateLight();
    this.setData({
      stagePickerOpen: !this.data.stagePickerOpen,
      guideTipOpen: false,
    });
  },

  toggleGuideTip() {
    vibrateLight();
    this.setData({
      guideTipOpen: !this.data.guideTipOpen,
      stagePickerOpen: false,
    });
  },

  toggleExample() {
    this.setData({ exampleOpen: !this.data.exampleOpen });
  },

  useExampleStarter() {
    if (String(this.data.value || "").trim()) {
      wx.showToast({ title: "输入框里已有内容，可直接修改", icon: "none" });
      return;
    }
    this.onValueChange({ detail: { value: "我想弄清楚：" } });
    this.setData({ exampleOpen: false });
  },

  onValueChange(event) {
    baseConfig.onValueChange.call(this, event);
    if (this.data.instantFeedbackMode || this.data.qualityBypassed) {
      this.setData({
        instantFeedbackMode: "",
        qualityBypassed: false,
        nextLabel: baseConfig.data.nextLabel,
      });
    }
  },

  onQualityRefine() {
    this.setData({
      instantFeedbackMode: "",
      qualityBypassed: false,
      nextLabel: baseConfig.data.nextLabel,
    });
  },

  onQualitySubmitAnyway() {
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
    if (review.crisisIntercept && review.safetyGuidance) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
        safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high", risk_level: "high" });
      }
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
        stateKind: "",
      });
      return;
    }
    this.setData({
      qualityBypassed: true,
      instantFeedbackMode: "feedback",
      instantFeedback: review.feedback,
      nextLabel: "确认并继续下一步",
    });
  },

  confirmAndContinue() {
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
    if (review.crisisIntercept && review.safetyGuidance) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
        safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high", risk_level: "high" });
      }
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
      });
      return;
    }
    return baseConfig.onContinue.call(this);
  },

  onContinue() {
    const validation = baseConfig.validate.call(this);
    if (validation) {
      return baseConfig.onContinue.call(this);
    }
    const review = evaluateWritingAndBuildFeedback({ kind: "ta_issue", text: this.data.value });
    if (review.crisisIntercept && review.safetyGuidance) {
      if (safetyState && typeof safetyState.applyRiskAssessment === "function") {
        safetyState.applyRiskAssessment(review.risk_assessment || { risk_tier: "high", risk_level: "high" });
      }
      this.setData({
        instantFeedbackMode: "crisis",
        crisisGuidance: review.safetyGuidance,
        instantFeedback: {},
        stateKind: "",
      });
      return;
    }
    if (this.data.instantFeedbackMode === "feedback") {
      return baseConfig.onContinue.call(this);
    }
    if (!this.data.qualityBypassed && review.qualityCheck.needsDetail) {
      this.setData({
        instantFeedbackMode: "quality",
        qualityCheck: review.qualityCheck,
        stateKind: "",
      });
      return;
    }
    this.setData({
      instantFeedbackMode: "feedback",
      instantFeedback: review.feedback,
      nextLabel: "确认并继续下一步",
      stateKind: "",
    });
  },

  selectChildStage(event) {
    const stageId = (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.stage) || "all";
    const profile = saveChildStage(stageId);
    vibrateLight();
    this.setData({
      activeChildStage: profile.id,
      activeStageProfile: profile,
      stagePickerOpen: false,
    });
  },

  toggleSelfCheckTile(event) {
    const id = event.currentTarget.dataset.id || "";
    if (!id) return;
    vibrateLight();
    this._selfCheckTouched = true;
    const current = Array.isArray(this.data.selectedSelfCheckIds) ? this.data.selectedSelfCheckIds.slice() : [];
    const idx = current.indexOf(id);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(id);
    const normalizedCurrent = normalizeSelectedTileIds(current);
    this.setData({
      selectedSelfCheckIds: normalizedCurrent,
      selectedSelfCheckCount: normalizedCurrent.length,
      selectedSelfCheckTiles: collectSelectedTiles(normalizedCurrent),
      selfCheckDiff: computeSelfCheckDiff(this.data.selfCheckHistory, normalizedCurrent),
      gridRelatedCards: getGridRelatedCards(normalizedCurrent),
      selfCheckTiles: decorateTiles(normalizedCurrent),
    });
  },

  openGridRelatedCard(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
    const cardId = String(dataset.id || "").trim();
    const title = String(dataset.title || "").trim();
    if (!cardId) return;
    wx.navigateTo({
      url: `/pages/task-detail/index?card_id=${encodeURIComponent(cardId)}&card_title=${encodeURIComponent(title)}`,
    });
  },

  openAssessmentsFromSelfCheck() {
    wx.navigateTo({ url: "/pages/assessment/index" });
  },

  async saveSelfCheckAndPractice() {
    if (this._savingSelfCheck) return;
    this._savingSelfCheck = true;
    this.setData({ savingSelfCheck: true });
    try {
      const topicRelease = getPerfectionismTopicReleaseState();
      const normalizedIds = normalizeSelectedTileIds(this.data.selectedSelfCheckIds);
      const saved = saveSelfCheckSelection(normalizedIds);
      const grid = buildSelfCheckGrid(normalizedIds);
      const now = new Date();
      const savedAt = now.toISOString();
      const dateIso = localDateIsoFrom(now);
      const stage = this.data.activeChildStage || "all";
      const existingHistory = mergeSelfCheckHistory(readLocalSelfCheckHistory(), this.data.selfCheckHistory);
      const latest = existingHistory.length ? existingHistory[existingHistory.length - 1] : null;
      const shouldAppend = (!latest && normalizedIds.length > 0)
        || (Boolean(latest) && (
          !sameIdList(latest.selected_ids, normalizedIds)
          || (Boolean(dateIso) && latest.date_iso !== dateIso && normalizedIds.length > 0)
        ));
      const nextHistory = shouldAppend
        ? writeLocalSelfCheckHistory([
          ...existingHistory,
          {
            id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            selected_ids: normalizedIds,
            grid,
            stage,
            saved_at: savedAt,
            date_iso: dateIso,
          },
        ])
        : writeLocalSelfCheckHistory(existingHistory);
      this.setData({
        selfCheckHistory: nextHistory,
        selfCheckDiff: computeSelfCheckDiff(nextHistory, normalizedIds),
      });
      if (isLoggedIn()) {
        const syncTask = Promise.resolve(
          patchPerfectionismCloudFields(api, {
            self_check_grid: grid,
            self_check_history: nextHistory,
          }),
        ).catch(() => null);
        if (typeof setTimeout === "function") {
          await Promise.race([
            syncTask,
            new Promise((resolve) => {
              const t = setTimeout(resolve, 2500);
              if (t && typeof t.unref === "function") t.unref();
            }),
          ]);
        } else {
          await syncTask;
        }
      }
      if (this._disposed) return;
      if (!topicRelease.allowed) {
        wx.navigateTo({ url: "/pages/task-detail/index?source=ta" });
        return;
      }
      const cardId = (saved && saved.recommendedCardId) || "pp_inner_referee";
      wx.navigateTo({
        url: `/pages/training-card/index?mode=perfectionism&card_ids=${encodeURIComponent(cardId)}&stage=${encodeURIComponent(stage)}`,
      });
    } finally {
      this._savingSelfCheck = false;
      if (!this._disposed) this.setData({ savingSelfCheck: false });
    }
  },

  skipSelfCheck() {
    wx.navigateTo({ url: "/pages/diary-form/index?mode=six_step" });
  },
});
