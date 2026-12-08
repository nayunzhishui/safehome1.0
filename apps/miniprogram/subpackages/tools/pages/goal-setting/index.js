const { createSafeHomeApi } = require("../../../../services/api");
const { isLoggedIn } = require("../../../../utils/authGuard");
const { beginServiceEntry, finishServiceConsent } = require("../../../../utils/serviceConsent");
const { createResilientForm } = require("../../../../utils/resilientForm");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../../../utils/uiTheme");

const api = createSafeHomeApi();

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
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

  async submitGoal() {
    const scene = (this.data.customScene.trim() || this.data.selectedScene).trim();
    const smartGoal = this.data.smartGoal.trim();

    if (!scene) {
      this.setData({ errorMessage: "请先选择或填写一个常见场景。" });
      return;
    }

    if (!smartGoal) {
      this.setData({ errorMessage: "请写下一个本周可以练习的小目标，或点击上方一键填入。" });
      return;
    }

    if (this.data.submitting || this._consentDisposed) return;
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
      if (this._consentDisposed) return;

      wx.showToast({
        title: "目标已保存",
        icon: "success",
      });

      if (goal && goal.id) {
        wx.navigateTo({
          url: `/pages/diary-form/index?goal_id=${encodeURIComponent(goal.id)}`,
          fail: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
            }
          },
        });
      }
    } catch (error) {
      if (this._consentDisposed) return;
      this.setData({
        errorMessage: error.message || "目标暂时没能保存，请检查网络后再试一次。",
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
