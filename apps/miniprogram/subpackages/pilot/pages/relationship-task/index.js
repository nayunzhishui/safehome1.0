// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { captureAuthSession, getAuthUser, isCurrentAuthSession, isLoggedIn } = require("../../../../utils/authGuard");
const { createPilotApi } = require("../../services/pilotApi");
const { beginServiceEntry, finishServiceConsent } = require("../../../../utils/serviceConsent");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createPilotApi();
const ALLOWED_ROLES = ["parent", "student", "researcher", "supervisor", "admin"];
const CONTEXTS = ["表白", "争吵", "冷战", "靠近", "边界表达", "被拒绝", "真实表达"];
const DRAFT_VERSION = 2;

// 4 色温润手账画笔色板（采用标准 RGB 字符串供 Canvas 2D 绘图上下文使用，零裸写十六进制）
const BRUSH_COLORS = [
  { key: "celadon", label: "青瓷", color: "rgb(35, 102, 110)" },
  { key: "terracotta", label: "赤陶", color: "rgb(184, 93, 67)" },
  { key: "ink", label: "墨青", color: "rgb(36, 52, 59)" },
  { key: "warmgray", label: "暖灰", color: "rgb(109, 119, 117)" },
];
const DEFAULT_BRUSH = BRUSH_COLORS[0];

function brushColorByKey(key) {
  const matched = BRUSH_COLORS.find((item) => item.key === key);
  return matched ? matched.color : DEFAULT_BRUSH.color;
}

function normalizeStrokes(rawStrokes = [], rawColors = []) {
  return (rawStrokes || []).map((stroke, index) => {
    if (Array.isArray(stroke)) {
      return {
        color: rawColors[index] || DEFAULT_BRUSH.color,
        points: stroke.map((point) => ({ x: Number(point.x) || 0, y: Number(point.y) || 0 })),
      };
    }
    const points = Array.isArray(stroke && stroke.points) ? stroke.points : [];
    return {
      color: (stroke && stroke.color) || rawColors[index] || DEFAULT_BRUSH.color,
      points: points.map((point) => ({ x: Number(point.x) || 0, y: Number(point.y) || 0 })),
    };
  }).filter((item) => item.points.length >= 2);
}

function cloneStrokes(strokes) {
  return (strokes || []).map((stroke) => ({
    color: stroke.color || DEFAULT_BRUSH.color,
    points: (stroke.points || []).map((point) => ({ x: point.x, y: point.y })),
  }));
}

function contextItemsFromAnswers(answers = {}) {
  return CONTEXTS.map((key, index) => {
    const value = String(answers[key] || "");
    return {
      key,
      label: key,
      value,
      count: value.length,
      answered: Boolean(value.trim()),
      expanded: index === 0 || Boolean(value.trim()),
    };
  });
}

function createIdempotencyKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

Page({
  isDraftOwner() {
    return !!this._draftOwner && String((wx.getStorageSync("auth_user") || {}).id || "") === this._draftOwner;
  },
  retryServiceEntry() {
    return this.onLoad(this._entryOptions || {});
  },
  returnToPrivacyHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
  returnToPrevious() {
    wx.navigateBack({
      delta: 1,
      fail: () => {
        wx.redirectTo({
          url: "/subpackages/tools/pages/program-list/index",
          fail: () => wx.switchTab({ url: "/pages/home/index" }),
        });
      },
    });
  },
  data: {
    uiThemeClass: getUiThemeClass(),
    roleBlocked: false,
    serviceReady: false,
    needsLogin: false,
    enrollmentId: "",
    taskType: "relationship_drawing",
    isDrawing: true,
    brushColors: BRUSH_COLORS,
    activeBrushKey: DEFAULT_BRUSH.key,
    contextItems: contextItemsFromAnswers(),
    answers: {},
    narration: "",
    narrationCount: 0,
    consent: false,
    saving: false,
    saveStatus: "尚未填写",
    draftRestored: false,
    hasLocalDraft: false,
    hasStrokes: false,
    canUndo: false,
    canRedo: false,
  },
  strokes: [],
  currentStroke: null,
  strokeSnapshot: null,
  history: [],
  future: [],
  draftKey: "",
  draftTimer: null,
  submissionKey: "",
  canvasNode: null,
  canvasCtx: null,
  canvasRect: null,

  async onLoad(options = {}) {
    this._entryOptions = options || {};
    const loggedIn = isLoggedIn();
    this.setData({ uiThemeClass: getUiThemeClass(), needsLogin: !loggedIn });
    const user = getAuthUser();
    const showcase = await api.getShowcaseAccess().catch(() => ({ enabled: false }));
    if (!showcase.enabled && user && !ALLOWED_ROLES.includes(user.role)) {
      this.setData({ roleBlocked: true, serviceReady: false, needsLogin: false });
      return;
    }
    this.setData({ roleBlocked: false });
    return beginServiceEntry(this, api, "relationship", options, "/subpackages/pilot/pages/relationship-task/index");
  },

  loadAfterConsent(options) {
    this._formSession = captureAuthSession();
    this._draftOwner = String((wx.getStorageSync("auth_user") || {}).id || "");
    const taskType = decodeURIComponent(options.type || "relationship_drawing");
    const enrollmentId = decodeURIComponent(options.enrollment_id || "");
    this.draftKey = `relationship_task_draft:${enrollmentId}:${taskType}:user:${encodeURIComponent(this._draftOwner)}`;
    this.submissionKey = createIdempotencyKey("relationship-task");
    this.setData(
      {
        enrollmentId,
        taskType,
        isDrawing: taskType === "relationship_drawing",
      },
      () => {
        this.restoreDraft();
        if (taskType === "relationship_drawing") {
          setTimeout(() => this.initCanvas2D(() => this.redrawCanvas()), 40);
        }
      },
    );
  },

  onReady() {
    if (this.data.isDrawing && this.data.serviceReady) {
      this.initCanvas2D(() => this.redrawCanvas());
    }
  },

  onPageScroll() {
    this.canvasRect = null;
  },

  onShow() {
    this._hidden = false;
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      return this.onLoad(this._entryOptions || {});
    }
    if (this._formSession && !isCurrentAuthSession(this._formSession)) {
      if (this.draftTimer) clearTimeout(this.draftTimer);
      this.draftTimer = null;
      this.strokes = [];
      this.history = [];
      this.future = [];
      this.currentStroke = null;
      this.strokeSnapshot = null;
      this.canvasNode = null;
      this.canvasCtx = null;
      this.canvasRect = null;
      this.setData({
        serviceReady: false,
        answers: {},
        contextItems: contextItemsFromAnswers(),
        narration: "",
        narrationCount: 0,
        consent: false,
        saving: false,
        draftRestored: false,
        hasLocalDraft: false,
        hasStrokes: false,
        canUndo: false,
        canRedo: false,
        activeBrushKey: DEFAULT_BRUSH.key,
        saveStatus: "尚未填写",
      });
      this.updateUnloadGuard(false);
      return this.onLoad(this._entryOptions || {});
    }
  },

  onHide() {
    this._hidden = true;
    this.persistDraftNow();
  },

  onUnload() {
    this._consentDisposed = true;
    finishServiceConsent(this, false);
    if (this.draftTimer) clearTimeout(this.draftTimer);
  },

  initCanvas2D(callback) {
    if (!this.data.isDrawing || typeof wx.createSelectorQuery !== "function") {
      if (typeof callback === "function") callback();
      return;
    }
    wx.createSelectorQuery()
      .in(this)
      .select("#relationshipCanvas")
      .fields({ node: true, size: true, rect: true })
      .exec((res) => {
        const entry = res && res[0];
        if (!entry || !entry.node) {
          if (typeof callback === "function") callback();
          return;
        }
        const canvas = entry.node;
        const width = entry.width || 320;
        const height = entry.height || 250;
        const dpr = (typeof wx.getWindowInfo === "function" ? wx.getWindowInfo().pixelRatio : 2) || 2;
        if (this.canvasNode !== canvas || canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.lineWidth = 3;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
        }
        this.canvasNode = canvas;
        this.canvasCtx = ctx;
        this.canvasRect = {
          left: Number(entry.left) || 0,
          top: Number(entry.top) || 0,
          width,
          height,
        };
        if (typeof callback === "function") callback();
      });
  },

  resolveTouchPoint(event) {
    const touch = (event.touches && event.touches[0]) || (event.changedTouches && event.changedTouches[0]);
    if (!touch) return null;
    if (Number.isFinite(touch.x) && Number.isFinite(touch.y)) {
      return { x: touch.x, y: touch.y };
    }
    const rect = this.canvasRect || { left: 0, top: 0 };
    if (Number.isFinite(touch.clientX) && Number.isFinite(touch.clientY)) {
      return { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
    }
    return null;
  },

  selectBrushColor(event) {
    if (this.data.saving) return;
    const key = event.currentTarget.dataset.key;
    if (!BRUSH_COLORS.some((item) => item.key === key)) return;
    this.setData({ activeBrushKey: key });
  },

  restoreDraft() {
    if (!this.isDraftOwner()) return;
    let draft = null;
    try {
      draft = wx.getStorageSync(this.draftKey);
    } catch (_error) {
      draft = null;
    }
    if (!draft || ![1, DRAFT_VERSION].includes(draft.version)) return;

    const answers = draft.answers && typeof draft.answers === "object" ? draft.answers : {};
    this.strokes = normalizeStrokes(draft.strokes || [], draft.strokeColors || []);
    this.submissionKey = draft.submissionKey || this.submissionKey;
    this.history = this.strokes.length ? [[]] : [];
    this.future = [];
    const activeBrushKey = BRUSH_COLORS.some((item) => item.key === draft.activeBrushKey)
      ? draft.activeBrushKey
      : DEFAULT_BRUSH.key;
    this.setData(
      {
        answers,
        contextItems: contextItemsFromAnswers(answers),
        narration: String(draft.narration || ""),
        narrationCount: String(draft.narration || "").length,
        consent: Boolean(draft.consent),
        activeBrushKey,
        saveStatus: "已恢复本机草稿",
        draftRestored: true,
        hasLocalDraft: true,
        hasStrokes: this.strokes.length > 0,
        canUndo: this.history.length > 0,
        canRedo: false,
      },
      () => {
        this.updateUnloadGuard(true);
        if (this.data.isDrawing && this.strokes.length) {
          setTimeout(() => this.initCanvas2D(() => this.redrawCanvas()), 40);
        }
      },
    );
  },

  hasDraftContent() {
    const hasAnswers = Object.values(this.data.answers || {}).some((value) => String(value || "").trim());
    return Boolean(this.strokes.length || this.data.narration.trim() || hasAnswers);
  },

  scheduleDraftSave() {
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.setData({ saveStatus: "正在保存到本机…" });
    this.draftTimer = setTimeout(() => this.persistDraftNow(), 220);
  },

  persistDraftNow() {
    if (!this.isDraftOwner()) return;
    if (!this.draftKey || this.data.saving) return;
    if (this.draftTimer) {
      clearTimeout(this.draftTimer);
      this.draftTimer = null;
    }
    const hasContent = this.hasDraftContent();
    try {
      if (!hasContent) {
        wx.removeStorageSync(this.draftKey);
        this.setData({ saveStatus: "尚未填写", hasLocalDraft: false, draftRestored: false });
        this.updateUnloadGuard(false);
        return;
      }
      wx.setStorageSync(this.draftKey, {
        version: DRAFT_VERSION,
        taskType: this.data.taskType,
        strokes: this.strokes.map((item) => item.points),
        strokeColors: this.strokes.map((item) => item.color),
        activeBrushKey: this.data.activeBrushKey,
        narration: this.data.narration,
        answers: this.data.answers,
        consent: this.data.consent,
        submissionKey: this.submissionKey,
        updatedAt: new Date().toISOString(),
      });
      this.setData({ saveStatus: "草稿已保存在本机", hasLocalDraft: true });
      this.updateUnloadGuard(true);
    } catch (_error) {
      this.setData({ saveStatus: "本机草稿保存失败，请先不要退出" });
    }
  },

  updateUnloadGuard(enabled) {
    if (enabled && wx.enableAlertBeforeUnload) {
      wx.enableAlertBeforeUnload({ message: "内容已保存在本机，但还没有提交。确定先离开吗？" });
      return;
    }
    if (!enabled && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
  },

  startStroke(event) {
    if (!this.data.isDrawing || this.data.saving) return;
    const begin = () => {
      const point = this.resolveTouchPoint(event);
      if (!point) return;
      this.strokeSnapshot = cloneStrokes(this.strokes);
      this.currentStroke = {
        color: brushColorByKey(this.data.activeBrushKey),
        points: [point],
      };
    };
    if (!this.canvasCtx || !this.canvasRect) {
      this.initCanvas2D(() => {
        this.redrawCanvas();
        begin();
      });
      return;
    }
    begin();
  },

  moveStroke(event) {
    if (!this.currentStroke || !this.canvasCtx) return;
    const point = this.resolveTouchPoint(event);
    if (!point) return;
    const previous = this.currentStroke.points[this.currentStroke.points.length - 1];
    this.currentStroke.points.push(point);
    const ctx = this.canvasCtx;
    ctx.strokeStyle = this.currentStroke.color;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(previous.x, previous.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  },

  endStroke() {
    if (this.currentStroke && this.currentStroke.points.length > 1) {
      this.history.push(this.strokeSnapshot || cloneStrokes(this.strokes));
      if (this.history.length > 30) this.history.shift();
      this.strokes.push(this.currentStroke);
      this.future = [];
      this.syncDrawingHistory();
      this.scheduleDraftSave();
    }
    this.currentStroke = null;
    this.strokeSnapshot = null;
  },

  syncDrawingHistory() {
    this.setData({
      hasStrokes: this.strokes.length > 0,
      canUndo: this.history.length > 0,
      canRedo: this.future.length > 0,
    });
  },

  redrawCanvas() {
    if (!this.canvasCtx || !this.canvasRect) {
      this.initCanvas2D(() => this.paintStrokes2D());
      return;
    }
    this.paintStrokes2D();
  },

  paintStrokes2D() {
    const ctx = this.canvasCtx;
    const rect = this.canvasRect;
    if (!ctx || !rect) return;
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    this.strokes.forEach((stroke) => {
      const points = stroke && stroke.points;
      if (!points || points.length < 2) return;
      ctx.strokeStyle = stroke.color || DEFAULT_BRUSH.color;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      points.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
      ctx.stroke();
    });
  },

  undoStroke() {
    if (!this.history.length || this.data.saving) return;
    this.future.push(cloneStrokes(this.strokes));
    this.strokes = this.history.pop();
    this.redrawCanvas();
    this.syncDrawingHistory();
    this.scheduleDraftSave();
  },

  redoStroke() {
    if (!this.future.length || this.data.saving) return;
    this.history.push(cloneStrokes(this.strokes));
    this.strokes = this.future.pop();
    this.redrawCanvas();
    this.syncDrawingHistory();
    this.scheduleDraftSave();
  },

  clearCanvas() {
    if (!this.strokes.length || this.data.saving) return;
    wx.showModal({
      title: "确认清空画布？",
      content: "当前画布上的全部笔画都会被清除；清空后仍可点“撤销”找回。",
      confirmText: "确认清空",
      cancelText: "先保留",
      success: (result) => {
        if (!result.confirm) return;
        this.history.push(cloneStrokes(this.strokes));
        if (this.history.length > 30) this.history.shift();
        this.strokes = [];
        this.future = [];
        this.redrawCanvas();
        this.syncDrawingHistory();
        this.scheduleDraftSave();
      },
    });
  },

  onNarrationInput(event) {
    const narration = event.detail.value;
    this.setData({ narration, narrationCount: narration.length });
    this.scheduleDraftSave();
  },

  toggleContext(event) {
    const key = event.currentTarget.dataset.key;
    const contextItems = this.data.contextItems.map((item) => (
      item.key === key ? { ...item, expanded: !item.expanded } : item
    ));
    this.setData({ contextItems });
  },

  onSentenceInput(event) {
    const key = event.currentTarget.dataset.key;
    const value = event.detail.value;
    const answers = { ...this.data.answers, [key]: value };
    const contextItems = this.data.contextItems.map((item) => (
      item.key === key
        ? { ...item, value, count: value.length, answered: Boolean(value.trim()) }
        : item
    ));
    this.setData({ answers, contextItems });
    this.scheduleDraftSave();
  },

  toggleConsent(event) {
    this.setData({ consent: (event.detail.value || []).includes("agree") });
    this.scheduleDraftSave();
  },

  flipConsent() {
    this.setData({ consent: !this.data.consent });
    this.scheduleDraftSave();
  },

  getCanvasSize() {
    if (this.canvasRect && this.canvasRect.width && this.canvasRect.height) {
      return Promise.resolve({ width: this.canvasRect.width, height: this.canvasRect.height });
    }
    return new Promise((resolve) => {
      wx.createSelectorQuery().in(this).select("#relationshipCanvas").boundingClientRect((rect) => {
        resolve({ width: rect && rect.width ? rect.width : 320, height: rect && rect.height ? rect.height : 250 });
      }).exec();
    });
  },

  async saveTask() {
    const session = captureAuthSession();
    const isCurrent = () => this.isDraftOwner() && !this._consentDisposed && !this._hidden && isCurrentAuthSession(session);
    if (this.data.saving || !isCurrent()) return;
    if (!this.data.consent) {
      wx.showToast({ title: "请先确认材料授权", icon: "none" });
      return;
    }
    const answers = Object.fromEntries(Object.entries(this.data.answers).filter(([, value]) => String(value || "").trim()));
    if (this.data.isDrawing && (!this.strokes.length || !this.data.narration.trim())) {
      wx.showToast({ title: "请画一些线条并写一句画外音", icon: "none" });
      return;
    }
    if (!this.data.isDrawing && !Object.keys(answers).length) {
      wx.showToast({ title: "请至少完成一个愿意回答的句子", icon: "none" });
      return;
    }
    this.setData({ saving: true, saveStatus: "正在提交…" });
    try {
      const canvasSize = this.data.isDrawing ? await this.getCanvasSize() : {};
      if (!isCurrent()) return;
      const saved = await api.createRelationshipTask(this.data.enrollmentId, {
        task_type: this.data.taskType,
        drawing_data: this.data.isDrawing
          ? {
            strokes: this.strokes.map((item) => item.points),
            stroke_colors: this.strokes.map((item) => item.color),
            canvas_width: canvasSize.width,
            canvas_height: canvasSize.height,
          }
          : {},
        narration: this.data.narration,
        answers,
        material_consent: true,
        idempotency_key: this.submissionKey,
      });
      if (!isCurrent()) return;
      api.trackProductEvent("relationship_step_completed", {
        action: "task_submitted",
        stage: "exploration",
        status: "success",
        source: "task_form",
      }).catch(() => {});
      wx.removeStorageSync(this.draftKey);
      this.updateUnloadGuard(false);
      this.submissionKey = createIdempotencyKey("relationship-task");
      this.setData({ saving: false, saveStatus: "已提交", hasLocalDraft: false, draftRestored: false });
      if (saved && (saved.risk_level === "medium" || saved.risk_level === "high")) {
        wx.showModal({
          title: "已转交人工关注",
          content: "这份内容不会生成普通自动解释。若你或他人正面临现实安全风险，请优先联系可信的人或当地紧急支持。",
          showCancel: false,
          confirmText: "我知道了",
          success: () => { if (isCurrent()) wx.navigateBack(); },
        });
        return;
      }
      wx.showToast({ title: "已保存", icon: "success" });
      setTimeout(() => { if (isCurrent()) wx.navigateBack(); }, 500);
    } catch (error) {
      if (!isCurrent()) return;
      api.trackProductEvent("relationship_task_save_failed", {
        action: "task_submit",
        stage: "exploration",
        status: "failed",
        retryable: Boolean(error && error.retryable),
        source: "task_form",
      }).catch(() => {});
      this.setData({ saving: false, saveStatus: "提交未完成，草稿已保存在本机" });
      this.persistDraftNow();
      wx.showToast({ title: error.message || "暂时没能提交，草稿还在", icon: "none" });
    } finally {
      if (this.isDraftOwner() && !this._consentDisposed) this.setData({ saving: false });
    }
  },
});
