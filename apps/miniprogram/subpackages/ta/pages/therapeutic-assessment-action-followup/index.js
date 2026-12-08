// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createTaApi } = require("../../services/taApi");
const { isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { getUiThemeClass, subscribeUiTheme } = require("../../../../utils/uiTheme");

const api = createTaApi();

function key(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (_err) {
    // ignore
  }
}

Page({
  data: {
    caseId: "",
    actionId: "",
    action: null,
    status: "completed",
    note: "",
    followupKind: "O",
    loading: true,
    needsLogin: false,
    saving: false,
    error: "",
    submitError: "",
    uiThemeClass: getUiThemeClass(),
  },

  syncUiTheme() {
    const nextThemeClass = getUiThemeClass();
    if (nextThemeClass !== this.data.uiThemeClass) {
      this.setData({ uiThemeClass: nextThemeClass });
    }
    if (!this._unsubscribeUiTheme) {
      this._unsubscribeUiTheme = subscribeUiTheme(() => {
        const updated = getUiThemeClass();
        if (updated !== this.data.uiThemeClass) {
          this.setData({ uiThemeClass: updated });
        }
      });
    }
  },

  onLoad(options = {}) {
    this.syncUiTheme();
    this._entryOptions = options || {};
    const caseId = decodeURIComponent(options.caseId || "");
    const actionId = decodeURIComponent(options.actionId || "");
    this.setData({ caseId, actionId });
    if (!requireLogin({
      redirectUrl: `/subpackages/ta/pages/therapeutic-assessment-action-followup/index?caseId=${encodeURIComponent(caseId)}&actionId=${encodeURIComponent(actionId)}`,
      message: "请先登录后再回看这次小行动。",
    })) {
      this.setData({ loading: false, needsLogin: true, error: "" });
      return;
    }
    this.setData({ needsLogin: false });
    this.load();
  },

  onShow() {
    this.syncUiTheme();
    if (!isLoggedIn()) {
      this.setData({ loading: false, needsLogin: true, error: "" });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
    }
  },

  goLogin() {
    requireLogin({
      redirectUrl: `/subpackages/ta/pages/therapeutic-assessment-action-followup/index?caseId=${encodeURIComponent(this.data.caseId)}&actionId=${encodeURIComponent(this.data.actionId)}`,
      message: "请先登录后再回看这次小行动。",
    });
  },

  onUnload() {
    if (typeof this._unsubscribeUiTheme === "function") {
      this._unsubscribeUiTheme();
      this._unsubscribeUiTheme = null;
    }
  },

  async load() {
    this.setData({ loading: true, error: "" });
    try {
      const result = await api.listTherapeuticAssessmentCases();
      const currentCase = (result.items || []).find((item) => item.id === this.data.caseId);
      const action = currentCase
        ? (currentCase.actions || []).find((item) => item.id === this.data.actionId)
        : null;
      if (!action) throw new Error("没有找到这次小行动记录。");
      this.setData({ action });
    } catch (error) {
      this.setData({ error: (error && error.message) || "行动记录暂时没有读取成功。" });
    } finally {
      this.setData({ loading: false });
    }
  },

  selectStatus(event) {
    vibrateLight();
    this.setData({ status: event.currentTarget.dataset.value });
  },

  selectKind(event) {
    vibrateLight();
    this.setData({ followupKind: event.currentTarget.dataset.value });
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value, submitError: "" });
  },

  async submit() {
    if (!this.data.action || !this.data.note.trim()) {
      this.setData({ submitError: "请先写下这次发生了什么，或仍有什么不确定。" });
      return;
    }
    this.setData({ saving: true, submitError: "" });
    try {
      const updated = await api.updateTherapeuticAssessmentAction(
        this.data.actionId,
        {
          status: this.data.status,
          followup_note: this.data.note.trim(),
          expected_version: this.data.action.version,
        },
        key("mini-ta-action-status"),
      );
      await api.createTherapeuticAssessmentActionFollowup(
        this.data.actionId,
        {
          kind: this.data.followupKind,
          content: this.data.note.trim(),
          observed_at: new Date().toISOString(),
          uncertainty_type: this.data.followupKind === "U" ? "unconfirmed" : undefined,
        },
        key("mini-ta-action-followup"),
      );
      this.setData({ action: updated });
      wx.showToast({ title: "已保存回看", icon: "success" });
      setTimeout(() => wx.redirectTo({ url: "/subpackages/ta/pages/therapeutic-assessment/index?tab=human" }), 500);
    } catch (error) {
      this.setData({ submitError: (error && error.message) || "暂时没有保存成功，请稍后重试。" });
    } finally {
      this.setData({ saving: false });
    }
  },

  openTrainingCard() {
    if (!this.data.action || !this.data.action.training_card_id) return;
    wx.navigateTo({
      url: `/pages/task-detail/index?card_id=${encodeURIComponent(this.data.action.training_card_id)}&source=ta`,
    });
  },
});
