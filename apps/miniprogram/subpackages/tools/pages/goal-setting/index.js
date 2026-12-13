// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn, captureAuthSession, isCurrentAuthSession } = require("../../../../utils/authGuard");
const { beginServiceEntry, finishServiceConsent } = require("../../../../utils/serviceConsent");
const { createResilientForm } = require("../../../../utils/resilientForm");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");
const safetyState = require("../../../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../../../utils/generatedRiskRules");
const {
  pullPerfectionismCloudState,
  patchPerfectionismCloudFields,
  loadIfThenAnchors,
  replaceIfThenAnchors,
} = require("../../../../utils/perfectionismFlow");
const {
  parseGoalToAnchor,
  normalizeAnchorItem,
  migrateAndMergeAnchors,
} = require("../../utils/capabilityWorkbench");

const api = createSafeHomeApi();

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function navigateSafe(url) {
  if (!url || typeof wx === "undefined" || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({
    url,
    fail: () => {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
      }
    },
  });
}

function navigateCrisis() {
  if (typeof wx === "undefined") return;
  if (typeof wx.navigateTo === "function") {
    wx.navigateTo({
      url: "/pages/emergency-guide/index",
      fail: () => {
        if (typeof wx.redirectTo === "function") {
          wx.redirectTo({ url: "/pages/emergency-guide/index" });
        }
      },
    });
    return;
  }
  if (typeof wx.redirectTo === "function") {
    wx.redirectTo({ url: "/pages/emergency-guide/index" });
  }
}

function formatMonthDayLabel(date) {
  const d = date instanceof Date ? date : new Date();
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

const sceneOptions = ["作业拖延", "考试成绩", "睡前冲突", "手机使用", "亲子沟通"];
const oldReactionOptions = ["反复催促", "声音变大", "讲道理停不下来", "直接批评", "沉默冷处理"];
const newReactionOptions = ["先停三秒", "先说出情绪", "问一个小问题", "给一个选择", "用一句话说明期待"];
const DRAFT_FIELDS = ["selectedScene", "customScene", "oldReaction", "newReaction", "smartGoal"];

function composeIfThenSentence(selectedScene, customScene, oldReaction, newReaction) {
  const scene = String(customScene || "").trim() || String(selectedScene || "日常互动").trim();
  const oldAct = String(oldReaction || "着急反应").trim();
  const newAct = String(newReaction || "先停三秒").trim();
  return `这周如果遇到「${scene}」而快要「${oldAct}」时，我就先「${newAct}」，至少练习 3 次。`;
}

Page({
  retryServiceEntry() { return this.onLoad(this._entryOptions || {}); },
  returnToPrivacyHome() {
    wx.switchTab({
      url: "/pages/home/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" });
        }
      },
    });
  },
  data: {
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    serviceReady: false,
    needsLogin: false,
    sceneOptions,
    oldReactionOptions,
    newReactionOptions,
    selectedScene: "作业拖延",
    customScene: "",
    oldReaction: "反复催促",
    newReaction: "先停三秒",
    ifThenDraft: composeIfThenSentence("作业拖延", "", "反复催促", "先停三秒"),
    ifThenCustomEdited: false,
    smartGoal: "",
    submitting: false,
    errorMessage: "",
    saveStatus: "尚未填写",
    draftRestored: false,
    slowSubmitting: false,
    showSavedHandoff: false,
    savedGoalId: "",
    savedGoalScene: "",
    anchorPreview: { trigger: "", action: "" },
    anchorPlanBInput: "",
    savingAnchor: false,
    anchorSaved: false,
    anchorSaveError: "",
  },

  onLoad(options = {}) {
    this.syncUiTheme();
    this._entryOptions = options || {};
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false });
    } else {
      this.setData({ needsLogin: false });
    }
    return beginServiceEntry(this, api, "goal", options, "/subpackages/tools/pages/goal-setting/index");
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false });
      return;
    }
    if (this.data.needsLogin && isLoggedIn()) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
    }
  },

  syncUiTheme() {
    const uiThemeClass = getUiThemeClass();
    const isMinimalTheme = getUiTheme() === THEME_MINIMAL;
    if (this.data.uiThemeClass !== uiThemeClass || this.data.isMinimalTheme !== isMinimalTheme) {
      this.setData({ uiThemeClass, isMinimalTheme });
    }
  },

  loadAfterConsent() {
    this.draftController = createResilientForm({
      storageKey: "safehome:resilientDraft:goal",
      fields: DRAFT_FIELDS,
      submissionPrefix: "goal",
      hasContent: (values) => Boolean(String(values.smartGoal || "").trim() || String(values.customScene || "").trim()),
    });
    const restored = this.draftController.restore();
    if (restored) {
      const vals = restored.values || {};
      const nextScene = vals.selectedScene || this.data.selectedScene;
      const nextCustom = vals.customScene || "";
      const nextOld = vals.oldReaction || this.data.oldReaction;
      const nextNew = vals.newReaction || this.data.newReaction;
      this.setData({
        ...vals,
        ifThenDraft: composeIfThenSentence(nextScene, nextCustom, nextOld, nextNew),
        ifThenCustomEdited: false,
        saveStatus: restored.saveStatus,
        draftRestored: true,
      });
    }
  },

  onHide() { if (this.draftController && !this.data.submitting) this.setData(this.draftController.flush(this.data)); },

  onUnload() {
    this._consentDisposed = true;
    if (this.slowTimer) {
      clearTimeout(this.slowTimer);
      this.slowTimer = null;
    }
    finishServiceConsent(this, false);
    if (this.draftController && !this.data.submitting) this.draftController.flush(this.data);
  },

  scheduleDraftSave() {
    if (!this.draftController) return;
    this.setData({ saveStatus: "正在保存草稿…" });
    this.draftController.schedule(this.data, (status) => this.setData(status));
  },

  refreshIfThenDraft(overrides = {}) {
    const nextScene = overrides.selectedScene !== undefined ? overrides.selectedScene : this.data.selectedScene;
    const nextCustom = overrides.customScene !== undefined ? overrides.customScene : this.data.customScene;
    const nextOld = overrides.oldReaction !== undefined ? overrides.oldReaction : this.data.oldReaction;
    const nextNew = overrides.newReaction !== undefined ? overrides.newReaction : this.data.newReaction;
    return composeIfThenSentence(nextScene, nextCustom, nextOld, nextNew);
  },

  selectScene(event) {
    vibrateLight();
    const val = event.currentTarget.dataset.value;
    this.setData({
      selectedScene: val,
      ifThenDraft: this.refreshIfThenDraft({ selectedScene: val }),
      ifThenCustomEdited: false,
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  selectOldReaction(event) {
    vibrateLight();
    const val = event.currentTarget.dataset.value;
    this.setData({
      oldReaction: val,
      ifThenDraft: this.refreshIfThenDraft({ oldReaction: val }),
      ifThenCustomEdited: false,
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  selectNewReaction(event) {
    vibrateLight();
    const val = event.currentTarget.dataset.value;
    this.setData({
      newReaction: val,
      ifThenDraft: this.refreshIfThenDraft({ newReaction: val }),
      ifThenCustomEdited: false,
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  onIfThenInput(event) {
    this.setData({ ifThenDraft: event.detail.value, ifThenCustomEdited: true });
  },

  applyIfThenToSmartGoal() {
    const text = String(this.data.ifThenDraft || "").trim();
    if (!text) return;
    vibrateLight();
    this.setData({ smartGoal: text, errorMessage: "" }, () => {
      this.scheduleDraftSave();
      wx.showToast({ title: "已填入下方目标框", icon: "success" });
    });
  },

  onTextInput(event) {
    const key = event.currentTarget.dataset.key;
    const value = event.detail.value;
    const patch = { [key]: value, errorMessage: "" };
    if (key === "customScene" && !this.data.ifThenCustomEdited) {
      patch.ifThenDraft = this.refreshIfThenDraft({ customScene: value });
    }
    this.setData(patch, () => this.scheduleDraftSave());
  },

  onAnchorPlanBInput(event) {
    this.setData({ anchorPlanBInput: event.detail.value, anchorSaveError: "" });
  },

  openDiaryWithGoal() {
    const goalId = String(this.data.savedGoalId || "").trim();
    if (!goalId) return;
    vibrateLight();
    navigateSafe(`/pages/diary-form/index?goal_id=${encodeURIComponent(goalId)}`);
  },

  openWorkbench() {
    vibrateLight();
    navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=rhythm");
  },

  async saveGoalAsAnchor() {
    if (this.data.savingAnchor || this.data.anchorSaved || this._consentDisposed) return;
    const preview = this.data.anchorPreview || {};
    const trigger = String(preview.trigger || "").trim();
    const action = String(preview.action || "").trim();
    const planB = String(this.data.anchorPlanBInput || "").trim().slice(0, 120);
    if (!trigger && !action) return;

    const risk = evaluateOfflineRisk(
      { text: [trigger, action, planB].filter(Boolean) },
      { state: safetyState.getEngineState() },
    );
    if (risk && risk.risk_tier === "high") {
      safetyState.applyRiskAssessment(risk);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "已为你优先打开安全支持指引", icon: "none" });
      }
      navigateCrisis();
      return;
    }
    if (risk && (risk.needs_confirmation || risk.risk_tier === "medium")) {
      safetyState.applyRiskAssessment(risk);
    }

    const session = captureAuthSession();
    this.setData({ savingAnchor: true, anchorSaveError: "" });
    try {
      const newAnchor = normalizeAnchorItem({
        id: `goal-anc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        trigger,
        action,
        plan_b: planB,
        source: "goal_setting",
        savedAt: formatMonthDayLabel(new Date()),
      });
      const pulled = await pullPerfectionismCloudState(api).catch(() => null);
      if (this._consentDisposed || !isCurrentAuthSession(session)) return;
      const cloudAnchors = pulled && pulled.state && Array.isArray(pulled.state.if_then_anchors)
        ? pulled.state.if_then_anchors
        : [];
      const { anchors: nextList } = migrateAndMergeAnchors(
        [newAnchor, ...cloudAnchors],
        null,
        loadIfThenAnchors(),
      );
      replaceIfThenAnchors(nextList);
      const res = await patchPerfectionismCloudFields(api, { if_then_anchors: nextList }, []);
      if (this._consentDisposed || !isCurrentAuthSession(session)) return;
      if (res && res.synced) {
        vibrateLight();
        this.setData({ savingAnchor: false, anchorSaved: true, anchorSaveError: "" });
        if (typeof api.trackProductEvent === "function") {
          api.trackProductEvent("retention_hook_set", { hook_type: "if_then_anchor", source: "goal_setting" }).catch(() => {});
        }
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已存入情境锚点库", icon: "success" });
        }
      } else {
        this.setData({
          savingAnchor: false,
          anchorSaved: false,
          anchorSaveError: (res && res.error && res.error.message) || "锚点暂时没能同步，已保存在本机，可点击重试。",
        });
      }
    } catch (error) {
      if (this._consentDisposed || !isCurrentAuthSession(session)) return;
      this.setData({
        savingAnchor: false,
        anchorSaveError: (error && error.message) || "锚点暂时没能同步，已保存在本机。",
      });
    }
  },

  async submitGoal() {
    const scene = (this.data.customScene.trim() || this.data.selectedScene).trim();
    const rawSmartGoal = this.data.smartGoal.trim();
    const smartGoal = rawSmartGoal || String(this.data.ifThenDraft || "").trim();

    if (!scene) {
      this.setData({ errorMessage: "请先选择或填写一个常见场景。" });
      return;
    }

    if (!smartGoal) {
      this.setData({ errorMessage: "请写下一个本周可以练习的小目标，或点击上方一键填入。" });
      return;
    }
    if (!rawSmartGoal && smartGoal) {
      this.setData({ smartGoal });
    }

    if (this.data.submitting || this._consentDisposed) return;

    const offlineRisk = evaluateOfflineRisk(
      { text: [scene, smartGoal] },
      { state: safetyState.getEngineState() },
    );
    if (offlineRisk && offlineRisk.risk_tier === "high") {
      safetyState.applyRiskAssessment(offlineRisk);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "已为你优先打开安全支持指引", icon: "none" });
      }
      navigateCrisis();
      return;
    }

    const session = captureAuthSession();
    if (this.draftController) this.setData(this.draftController.flush(this.data));
    this.setData({ submitting: true, slowSubmitting: false, errorMessage: "" });
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.slowTimer = setTimeout(() => {
      this.slowTimer = null;
      if (!this._consentDisposed) this.setData({ slowSubmitting: true });
    }, 8000);

    try {
      const goal = await api.createGoal({
        scene,
        smart_goal: smartGoal,
        motivation: `希望减少的旧反应：${this.data.oldReaction}；希望练习的新反应：${this.data.newReaction}`,
        status: "active",
        client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
      });

      if (this.draftController) this.draftController.clear();
      if (this._consentDisposed || !isCurrentAuthSession(session)) return;

      if (goal && goal.risk_level === "high") {
        safetyState.applyRiskAssessment({
          risk_tier: "high",
          risk_level: "high",
          safe_response: goal.safe_response,
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已为你优先打开安全支持指引", icon: "none" });
        }
        navigateCrisis();
        return;
      }

      if (offlineRisk && (offlineRisk.needs_confirmation || offlineRisk.risk_tier === "medium")) {
        safetyState.applyRiskAssessment(offlineRisk);
      }

      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({
          title: "目标已保存",
          icon: "success",
        });
      }

      if (goal && goal.id) {
        if (typeof api.trackProductEvent === "function") {
          api.trackProductEvent("retention_hook_set", { hook_type: "goal_set", source: "goal_setting" }).catch(() => {});
        }
        const anchorPreview = parseGoalToAnchor(scene, this.data.oldReaction, this.data.newReaction, smartGoal);
        this.setData({
          showSavedHandoff: true,
          savedGoalId: String(goal.id),
          savedGoalScene: scene,
          anchorPreview,
          anchorPlanBInput: "",
          savingAnchor: false,
          anchorSaved: false,
          anchorSaveError: "",
          saveStatus: "目标已保存",
        });
        if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
          wx.pageScrollTo({ scrollTop: 0, duration: 240, fail: () => {} });
        }
      }
    } catch (error) {
      if (this._consentDisposed || !isCurrentAuthSession(session)) return;
      this.setData({
        errorMessage: (error && error.message) || "目标暂时没能保存，请检查网络后再试一次。",
      });
    } finally {
      if (this.slowTimer) {
        clearTimeout(this.slowTimer);
        this.slowTimer = null;
      }
      if (!this._consentDisposed) {
        this.setData({ submitting: false, slowSubmitting: false });
      }
    }
  },
});
