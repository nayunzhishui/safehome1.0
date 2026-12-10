// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");
const { beginSupervisionEntry, finishServiceConsent } = require("../../utils/staffConsent");
const { getAuthUser, isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { createResilientForm } = require("../../../../utils/resilientForm");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createStaffApi();
const DRAFT_FIELDS = ["selectedSource", "message", "contact", "riskHint"];

const HISTORY_STATUS_LABELS = {
  pending: "已发给老师，待查看",
  acknowledged: "老师已接单",
  in_review: "老师正在阅读",
  replied: "老师已回复",
  resolved: "已完成本次支持",
  transferred: "已转介处理",
  closed: "已归档",
};

function statusTone(status) {
  if (status === "replied" || status === "resolved") return "teal";
  if (status === "pending" || status === "acknowledged" || status === "in_review") return "warn";
  return "neutral";
}

function dayText(value) {
  const matched = String(value || "").match(/^\d{4}-(\d{2})-(\d{2})/);
  return matched ? `${Number(matched[1])}月${Number(matched[2])}日` : "";
}

function formatDateTime(value) {
  const parsed = Date.parse(String(value || "").replace(/(\.\d{3})\d+/, "$1"));
  if (!Number.isFinite(parsed)) return String(value || "").slice(0, 16).replace("T", " ");
  const date = new Date(parsed);
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

Page({
  retryServiceEntry() {
    return this.onLoad(this._entryOptions || {});
  },

  returnToPrivacyHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },

  data: {
    uiThemeClass: getUiThemeClass(),
    serviceReady: false,
    needsLogin: false,
    isStaff: false,
    canViewHistory: false,
    diaryId: "",
    sourceOptions: [
      { key: "none:", type: "", id: "", title: "先不附上具体记录", meta: "直接写下此刻想和老师说的事", selected: true },
    ],
    selectedSource: { type: "", id: "", title: "先不附上具体记录" },
    loadingSources: true,
    sourceError: "",
    message: "",
    contact: "",
    riskHint: "",
    submitting: false,
    successMessage: "",
    errorMessage: "",
    saveStatus: "尚未填写",
    draftRestored: false,
    slowSubmitting: false,
    historyExpanded: true,
    historyLoading: false,
    historyError: "",
    historyItems: [],
    historyTotal: 0,
  },

  onLoad(options = {}) {
    this._entryOptions = options || {};
    const loggedIn = isLoggedIn();
    const user = getAuthUser();
    const role = String((user && user.role) || "");
    const isStaff = ["researcher", "supervisor", "admin"].includes(role);
    const canViewHistory = ["parent", "student"].includes(role);
    this.setData({
      uiThemeClass: getUiThemeClass(),
      needsLogin: !loggedIn,
      serviceReady: loggedIn ? this.data.serviceReady : false,
      isStaff,
      canViewHistory,
    });
    return beginSupervisionEntry(this, api, options, "/subpackages/staff/pages/supervision/index");
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (!isLoggedIn()) {
      this.setData({ needsLogin: true, serviceReady: false });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
    }
  },

  async loadAfterConsent(options) {
    const diaryId = decodeURIComponent(options.diary_id || "");
    if (!requireLogin({
      redirectUrl: `/subpackages/staff/pages/supervision/index?diary_id=${encodeURIComponent(diaryId)}`,
      message: "请先登录后再联系项目支持老师。",
    })) {
      return;
    }
    const user = getAuthUser();
    const role = String((user && user.role) || "");
    const isStaff = ["researcher", "supervisor", "admin"].includes(role);
    const canViewHistory = ["parent", "student"].includes(role);
    this.setData({ diaryId, isStaff, canViewHistory });
    this.draftController = createResilientForm({
      storageKey: "safehome:resilientDraft:supervision",
      fields: DRAFT_FIELDS,
      submissionPrefix: "supervision",
      hasContent: (values) => Boolean(
        String(values.message || "").trim()
          || String(values.contact || "").trim()
          || String(values.riskHint || "").trim(),
      ),
    });
    const restored = this.draftController.restore();
    if (restored) {
      this.setData({ ...restored.values, saveStatus: restored.saveStatus, draftRestored: true });
    }
    const tasks = [this.loadSourceOptions(diaryId)];
    if (canViewHistory) tasks.push(this.loadOwnHistory());
    await Promise.all(tasks);
  },

  onHide() {
    if (this.draftController && !this.data.submitting) {
      this.setData(this.draftController.flush(this.data));
    }
  },

  onUnload() {
    this._consentDisposed = true;
    finishServiceConsent(this, false);
    if (this.slowTimer) clearTimeout(this.slowTimer);
    if (this.draftController && !this.data.submitting) {
      this.draftController.flush(this.data);
    }
  },

  scheduleDraftSave() {
    if (!this.draftController) return;
    this.setData({ saveStatus: "正在保存草稿…" });
    this.draftController.schedule(this.data, (status) => this.setData(status));
  },

  async loadSourceOptions(diaryId) {
    this.setData({ loadingSources: true, sourceError: "" });
    try {
      const [diariesPayload, assessmentsPayload] = await Promise.all([
        api.listDiaries({ limit: 8 }),
        api.listAssessmentResults({ limit: 8 }),
      ]);
      const diaryOptions = (diariesPayload.items || []).map((item) => ({
        key: `diary:${item.id}`,
        type: "diary",
        id: item.id,
        title: `${dayText(item.created_at) || "最近"} 的情绪记录`,
        meta: item.scene || String(item.event_description || "").slice(0, 42) || item.parent_emotion || "日常事件",
        sourceTitle: `情绪日记 / ${item.scene || item.parent_emotion || "具体事件"}`,
      }));
      const assessmentOptions = (assessmentsPayload.items || []).map((item) => ({
        key: `assessment:${item.id}`,
        type: "assessment",
        id: item.id,
        title: `${dayText(item.created_at) || "最近"} 的支持性自评`,
        meta: item.worksheet_title || "支持性自评结果",
        sourceTitle: `支持性自评 / ${item.worksheet_title || "支持性测评"}`,
      }));
      const options = [
        { key: "none:", type: "", id: "", title: "先不附上具体记录", meta: "直接写下此刻想和老师说的事" },
        ...diaryOptions,
        ...assessmentOptions,
      ];
      const restoredSource = (this.sourceChosenManually || this.data.draftRestored) ? this.data.selectedSource : null;
      const selected = (restoredSource && options.find((item) => item.type === restoredSource.type && item.id === restoredSource.id))
        || options.find((item) => item.type === "diary" && item.id === diaryId)
        || options[0];
      this.setData({
        sourceOptions: options.map((item) => ({ ...item, selected: item.type === selected.type && item.id === selected.id })),
        selectedSource: selected,
        loadingSources: false,
      });
    } catch (error) {
      this.setData({
        loadingSources: false,
        sourceError: error.message || "近期记录暂时没能读取，你可以重试或直接写下想说的话。",
      });
    }
  },

  async loadOwnHistory() {
    if (!this.data.canViewHistory) return;
    this.setData({ historyLoading: true, historyError: "" });
    try {
      const payload = await api.listOwnSupervisionRequests({ limit: 20, offset: 0 });
      const items = (payload.items || []).map((item) => ({
        ...item,
        statusLabel: HISTORY_STATUS_LABELS[item.status] || "处理中",
        statusTone: statusTone(item.status),
        createdText: formatDateTime(item.created_at),
        repliedText: item.replied_at ? formatDateTime(item.replied_at) : "",
      }));
      this.setData({
        historyItems: items,
        historyTotal: Number(payload.total !== undefined ? payload.total : items.length),
        historyLoading: false,
      });
    } catch (error) {
      if (error && (error.status === 403 || error.status === 404)) {
        this.setData({ historyLoading: false, historyItems: [], historyTotal: 0 });
        return;
      }
      this.setData({
        historyLoading: false,
        historyError: error.message || "历史申请暂时未能读取，请稍后重试。",
      });
    }
  },

  toggleHistory() {
    this.setData({ historyExpanded: !this.data.historyExpanded });
  },

  retrySources() {
    return this.loadSourceOptions(this.data.diaryId);
  },

  selectSource(event) {
    this.sourceChosenManually = true;
    const type = event.currentTarget.dataset.type || "";
    const id = event.currentTarget.dataset.id || "";
    const selected = this.data.sourceOptions.find((item) => item.type === type && item.id === id) || this.data.sourceOptions[0];
    this.setData({
      selectedSource: selected,
      sourceOptions: this.data.sourceOptions.map((item) => ({
        ...item,
        selected: item.type === selected.type && item.id === selected.id,
      })),
    }, () => this.scheduleDraftSave());
  },

  onTextInput(event) {
    const key = event.currentTarget.dataset.key;
    this.setData({
      [key]: String((event.detail && event.detail.value) || ""),
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  async submitSupervision() {
    if (!this.data.serviceReady) return;
    const message = this.data.message.trim();
    if (!message) {
      this.setData({ errorMessage: "请先写下想请老师帮你看看的一段话。" });
      return;
    }
    if (this.data.submitting) return;
    if (this.draftController) this.setData(this.draftController.flush(this.data));
    this.setData({ submitting: true, slowSubmitting: false, successMessage: "", errorMessage: "" });
    this.slowTimer = setTimeout(() => this.setData({ slowSubmitting: true }), 8000);

    try {
      await api.createSupervision({
        source_type: this.data.selectedSource.type || undefined,
        source_id: this.data.selectedSource.id || undefined,
        source_title: this.data.selectedSource.sourceTitle || this.data.selectedSource.title || undefined,
        message,
        contact: this.data.contact.trim(),
        risk_hint: this.data.riskHint.trim(),
        risk_level: "low",
        client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
      });

      if (this.draftController) this.draftController.clear();
      this.setData({
        successMessage: "已发给项目支持老师，一般会在 5 个工作日内查阅并回复。如遇紧急安全情况请优先拨打 12356 / 120 / 110 / 12338。",
        message: "",
        contact: "",
        riskHint: "",
        saveStatus: "已发出",
        draftRestored: false,
      });
      if (this.data.canViewHistory) {
        await this.loadOwnHistory();
      }
    } catch (error) {
      this.setData({
        errorMessage: error.message || "这次发送暂时没能成功，草稿已保留，请检查网络后再试一次。",
      });
    } finally {
      if (this.slowTimer) clearTimeout(this.slowTimer);
      this.setData({ submitting: false, slowSubmitting: false });
    }
  },

  openEmergencyGuide() {
    wx.navigateTo({ url: "/pages/emergency-guide/index" });
  },

  openStaffDashboard() {
    wx.navigateTo({ url: "/subpackages/staff/pages/researcher-dashboard/index" });
  },

  openSupportAssistant() {
    wx.navigateTo({
      url: "/subpackages/staff/pages/support-assistant/index",
      fail: () => {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
        }
      },
    });
  },

  goHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
