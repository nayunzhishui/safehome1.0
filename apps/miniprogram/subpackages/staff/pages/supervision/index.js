// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");
const { beginSupervisionEntry, finishServiceConsent } = require("../../utils/staffConsent");
const authGuard = require("../../../../utils/authGuard");
const { getAuthUser, isLoggedIn, requireLogin } = authGuard;
const { parseLocalDate, formatLocalDateParts, formatLocalMDHM } = require("../../../../utils/chart");
const { createResilientForm } = require("../../../../utils/resilientForm");
const { applyRiskAssessment, getEngineState } = require("../../../../utils/safetyState");
const { evaluateOfflineRisk } = require("../../../../utils/generatedRiskRules");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

function safeCaptureSession() {
  if (typeof authGuard.captureAuthSession === "function") return authGuard.captureAuthSession();
  const u = getAuthUser();
  return { userId: String((u && u.id) || ""), token: isLoggedIn() ? "active" : "" };
}

function safeIsCurrentSession(session) {
  if (typeof authGuard.isCurrentAuthSession === "function") return authGuard.isCurrentAuthSession(session);
  const cur = safeCaptureSession();
  return Boolean(session && session.userId === cur.userId && session.token === cur.token);
}

const api = createStaffApi();
const DRAFT_FIELDS = ["selectedSource", "message", "contact", "riskHint"];

const NON_REALTIME_AGREEMENT = "这里可以给项目支持老师留言，之后在本页查看补充回复。留言不会实时处理，暂不承诺具体回复时间。遇到紧急安全情况，请优先使用紧急安全指引。";
const DEFAULT_HIGH_RISK_RESPONSE = "系统识别到这段留言可能涉及紧急安全风险。这里不会实时处理，请立即联系身边可信赖的成年人、当地紧急服务，或前往紧急安全指引求助。";
const DK09_HOTLINES_TEXT = "12356 / 120 / 110 / 12338";
const STARTER_CHIPS = [
  { id: "stuck_talk", label: "卡住的亲子对话", text: "最近和孩子卡住的一段对话是：" },
  { id: "ease_burnout", label: "耗竭时先减负", text: "这几天让我最累、最想先松一点的是：" },
  { id: "assessment_doubt", label: "测评结果疑惑", text: "看测评或记录时，我有点拿不准的是：" },
];

const HISTORY_STATUS_LABELS = {
  pending: "已发给老师，待查看",
  acknowledged: "老师已接单",
  in_review: "老师正在阅读",
  replied: "老师已回复",
  resolved: "已完成本次支持",
  transferred: "已转介处理",
  closed: "已归档",
  withdrawn: "已撤回",
};

function isWithdrawnItem(item) {
  if (!item || typeof item !== "object") return false;
  const reason = String(item.resolution_reason || item.resolution_code || "").trim();
  return item.status === "withdrawn" || (item.status === "closed" && reason === "user_withdrawn");
}

function resolveHistoryStatusLabel(item) {
  if (isWithdrawnItem(item)) return "已撤回";
  return HISTORY_STATUS_LABELS[item && item.status] || "处理中";
}

function statusTone(item) {
  if (isWithdrawnItem(item)) return "neutral";
  const status = item && item.status;
  if (status === "replied" || status === "resolved") return "teal";
  if (status === "pending" || status === "acknowledged" || status === "in_review") return "warn";
  return "neutral";
}

function resolveHistoryEmptyReplyHint(item) {
  if (isWithdrawnItem(item)) return "你已主动撤回这条留言，不再等待支持老师处理。";
  const status = item && item.status;
  if (status === "closed" || status === "resolved") return "本次留言申请已结束。";
  return "留言不会实时处理，支持老师查阅后会在这里和站内消息中补充回复。";
}

function dayText(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const parts = formatLocalDateParts(raw);
  if (parts && parts.ym && parts.dayNum && parts.dayNum !== "--") {
    const month = Number(parts.ym.split("-")[1]);
    const day = Number(parts.dayNum);
    if (Number.isFinite(month) && Number.isFinite(day)) {
      return `${month}月${day}日`;
    }
  }
  const mdhm = formatLocalMDHM(raw);
  if (mdhm) return mdhm.split(" ")[0];
  const matched = raw.match(/^\d{4}-(\d{2})-(\d{2})/);
  return matched ? `${Number(matched[1])}月${Number(matched[2])}日` : "";
}

function formatDateTime(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const parsed = parseLocalDate(raw);
  if (parsed) {
    const pad = (number) => String(number).padStart(2, "0");
    const datePart = `${parsed.y}-${pad(parsed.m)}-${pad(parsed.d)}`;
    return parsed.hasTime ? `${datePart} ${pad(parsed.hh)}:${pad(parsed.mm)}` : datePart;
  }
  const parts = formatLocalDateParts(raw);
  if (parts && parts.ym && parts.dayNum && parts.dayNum !== "--") {
    return parts.timeText ? `${parts.ym}-${parts.dayNum} ${parts.timeText}` : `${parts.ym}-${parts.dayNum}`;
  }
  return raw.slice(0, 16).replace("T", " ");
}

function resolveErrorStatus(error) {
  if (!error || typeof error !== "object") return 0;
  return Number(error.status || error.statusCode || 0) || 0;
}

function extractRiskFeedback(created) {
  const payload = created && typeof created === "object" ? created : {};
  const risk = payload.risk && typeof payload.risk === "object" ? payload.risk : {};
  const assessment = risk.risk_assessment && typeof risk.risk_assessment === "object" ? risk.risk_assessment : {};
  const riskLevel = String(
    risk.risk_level || assessment.risk_tier || payload.risk_level || "low"
  ).trim().toLowerCase();
  const safetyRoute = String(risk.safety_route || "").trim().toLowerCase();
  const topSafeResponse = String(payload.safe_response || "").trim();
  const nestedSafeResponse = String(risk.safe_response || assessment.safe_response || "").trim();
  const isDefaultLowNotice = nestedSafeResponse.includes("未命中需要人工安全复核");
  const effectiveSafeResponse = topSafeResponse || (!isDefaultLowNotice ? nestedSafeResponse : "");
  const isHighRisk = Boolean(
    riskLevel === "high"
    || riskLevel === "crisis"
    || riskLevel === "elevated_crisis"
    || safetyRoute === "urgent_human_review"
    || topSafeResponse
    || (riskLevel !== "low" && effectiveSafeResponse)
  );
  return {
    riskLevel,
    safetyRoute,
    isHighRisk,
    safeResponse: effectiveSafeResponse,
    boundaryNotice: String(payload.boundary_notice || risk.boundary_notice || "").trim(),
    riskAssessment: Object.keys(assessment).length ? assessment : null,
  };
}

function toastNone(title) {
  if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
    wx.showToast({ title, icon: "none" });
  }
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
    agreementCopy: NON_REALTIME_AGREEMENT,
    hotlinesText: DK09_HOTLINES_TEXT,
    starterChips: STARTER_CHIPS,
    serviceReady: false,
    needsLogin: false,
    isStaff: false,
    isParticipant: false,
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
    highRiskAlert: false,
    highRiskResponse: "",
    highRiskBoundary: "",
    saveStatus: "尚未填写",
    draftRestored: false,
    slowSubmitting: false,
    historyExpanded: true,
    historyLoading: false,
    historyState: "idle", // idle | list | empty | auth_role | unavailable | error
    historyStateTitle: "",
    historyError: "",
    historyNotice: "",
    withdrawingId: "",
    historyItems: [],
    historyTotal: 0,
  },

  async onLoad(options = {}) {
    this._disposed = false;
    this._consentDisposed = false;
    this._entryOptions = options || {};
    this._session = safeCaptureSession();
    const loggedIn = isLoggedIn();
    const user = getAuthUser();
    const role = String((user && user.role) || "");
    const isStaff = ["researcher", "supervisor", "admin"].includes(role);
    const isParticipant = ["parent", "student"].includes(role);
    this.setData({
      uiThemeClass: getUiThemeClass(),
      needsLogin: !loggedIn,
      serviceReady: loggedIn && isStaff ? true : false,
      isStaff,
      isParticipant,
      canViewHistory: isParticipant,
    });
    if (loggedIn && isStaff) {
      return;
    }
    if (loggedIn && !isParticipant) {
      return;
    }
    const ready = await beginSupervisionEntry(this, api, options, "/subpackages/staff/pages/supervision/index");
    // 已登录参与者即使暂未重新同意新提交知情说明，仍可查看并撤回自己之前已提交的待处理申请。
    if (!ready && !this._disposed && isLoggedIn() && isParticipant) {
      await this.loadOwnHistory();
    }
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (this._session && !safeIsCurrentSession(this._session)) {
      this._session = safeCaptureSession();
      this.draftController = null;
      this.sourceChosenManually = false;
      this.setData({
        needsLogin: !isLoggedIn(),
        serviceReady: false,
        isStaff: false,
        isParticipant: false,
        canViewHistory: false,
        message: "",
        contact: "",
        riskHint: "",
        successMessage: "",
        errorMessage: "",
        historyItems: [],
        historyTotal: 0,
        historyState: "idle",
        historyError: "",
        historyNotice: "",
        highRiskAlert: false,
        highRiskResponse: "",
        highRiskBoundary: "",
      });
      if (isLoggedIn()) this.onLoad(this._entryOptions || {});
      return;
    }
    if (!isLoggedIn()) {
      this.setData({
        needsLogin: true,
        serviceReady: false,
        isStaff: false,
        isParticipant: false,
        canViewHistory: false,
        historyItems: [],
        historyTotal: 0,
        historyState: "idle",
        historyError: "",
        historyNotice: "",
        highRiskAlert: false,
        highRiskResponse: "",
        highRiskBoundary: "",
      });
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
    const isParticipant = ["parent", "student"].includes(role);
    this.setData({ diaryId, isStaff, isParticipant, canViewHistory: isParticipant });
    if (!isParticipant) {
      return;
    }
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
    await Promise.all([this.loadSourceOptions(diaryId), this.loadOwnHistory()]);
  },

  onHide() {
    if (this.draftController && !this.data.submitting) {
      this.setData(this.draftController.flush(this.data));
    }
  },

  onUnload() {
    this._disposed = true;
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
    if (!this.data.isParticipant) return;
    this.setData({ loadingSources: true, sourceError: "" });
    try {
      const [diariesPayload, assessmentsPayload] = await Promise.all([
        api.listDiaries({ limit: 8 }),
        api.listAssessmentResults({ limit: 8 }),
      ]);
      if (this._disposed) return;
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
      if (this._disposed) return;
      this.setData({
        loadingSources: false,
        sourceError: (error && error.message) || "近期记录暂时没能读取，你可以重试或直接写下想说的话。",
      });
    }
  },

  async loadOwnHistory() {
    if (!this.data.canViewHistory || !isLoggedIn()) return;
    this.setData({ historyLoading: true, historyError: "", historyStateTitle: "" });
    try {
      const payload = await api.listOwnSupervisionRequests({ limit: 20, offset: 0 });
      if (this._disposed) return;
      const items = (payload.items || []).map((item) => ({
        ...item,
        statusLabel: resolveHistoryStatusLabel(item),
        statusTone: statusTone(item),
        canWithdraw: item.status === "pending",
        isWithdrawn: isWithdrawnItem(item),
        emptyReplyHint: resolveHistoryEmptyReplyHint(item),
        createdText: formatDateTime(item.created_at),
        repliedText: item.replied_at ? formatDateTime(item.replied_at) : "",
      }));
      this.setData({
        historyItems: items,
        historyTotal: Number(payload.total !== undefined ? payload.total : items.length),
        historyLoading: false,
        historyState: items.length ? "list" : "empty",
        historyStateTitle: items.length ? "" : "暂无留言记录",
        historyError: "",
      });
    } catch (error) {
      if (this._disposed) return;
      const status = resolveErrorStatus(error);
      const code = String((error && error.code) || "");
      if (status === 404 || status === 503 || code === "not_found" || code === "supervision_preconditions_unmet") {
        this.setData({
          historyLoading: false,
          historyItems: [],
          historyTotal: 0,
          historyState: "unavailable",
          historyStateTitle: "服务未开放或暂不可用",
          historyError: (error && error.message && code === "supervision_preconditions_unmet")
            ? error.message
            : "人工支持留言服务当前未开放或暂不可用，请稍后再试；遇到紧急安全情况请直接使用紧急安全指引。",
        });
        return;
      }
      if (status === 401 || status === 403 || code === "auth_required" || code === "unauthorized" || code === "forbidden") {
        this.setData({
          historyLoading: false,
          historyItems: [],
          historyTotal: 0,
          historyState: "auth_role",
          historyStateTitle: "登录权限或角色受限",
          historyError: status === 401 || code === "auth_required" || code === "unauthorized"
            ? "登录状态已过期，请重新登录后再查看你的留言记录。"
            : "当前账号角色没有权限查看参与者留言记录，请使用家长或学生账号登录。",
        });
        return;
      }
      this.setData({
        historyLoading: false,
        historyState: "error",
        historyStateTitle: "历史记录暂时未能读取",
        historyError: (error && error.message) || "历史留言暂时未能读取，请检查网络后重试。",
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

  applyStarterChip(event) {
    const chipId = String((event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id) || "").trim();
    const chip = STARTER_CHIPS.find((item) => item.id === chipId);
    if (!chip) return;
    const current = String(this.data.message || "");
    if (current.includes(chip.text)) {
      toastNone("这句起笔已在留言框里了");
      return;
    }
    const trimmed = current.trimEnd();
    const nextMessage = trimmed ? `${trimmed}\n${chip.text}` : chip.text;
    this.setData({
      message: nextMessage,
      successMessage: "",
      errorMessage: "",
    }, () => this.scheduleDraftSave());
  },

  async submitSupervision() {
    if (!this.data.serviceReady || !this.data.isParticipant) return;
    const message = this.data.message.trim();
    if (!message) {
      this.setData({ errorMessage: "请先写下想请老师帮你看看的一段话。" });
      return;
    }
    if (this.data.submitting) return;
    let offlineRisk = null;
    try {
      const eng = typeof getEngineState === "function" ? getEngineState() : {};
      offlineRisk = evaluateOfflineRisk({ text: [message, this.data.riskHint].filter(Boolean).join("\n") }, { state: eng });
    } catch (_err) {
      offlineRisk = null;
    }
    if (offlineRisk && (offlineRisk.risk_tier === "high" || offlineRisk.risk_level === "high")) {
      try { applyRiskAssessment(offlineRisk); } catch (_err) {}
      this.setData({
        highRiskAlert: true,
        highRiskResponse: offlineRisk.safe_response || DEFAULT_HIGH_RISK_RESPONSE,
        highRiskBoundary: "",
        successMessage: "",
        errorMessage: "",
      });
      this.openEmergencyGuide();
      return;
    }
    if (this.draftController) this.setData(this.draftController.flush(this.data));
    this.setData({
      submitting: true,
      slowSubmitting: false,
      successMessage: "",
      errorMessage: "",
      historyNotice: "",
    });
    this.slowTimer = setTimeout(() => {
      if (!this._disposed) this.setData({ slowSubmitting: true });
    }, 8000);

    try {
      const created = await api.createSupervision({
        source_type: this.data.selectedSource.type || undefined,
        source_id: this.data.selectedSource.id || undefined,
        source_title: this.data.selectedSource.sourceTitle || this.data.selectedSource.title || undefined,
        message,
        contact: this.data.contact.trim(),
        risk_hint: this.data.riskHint.trim(),
        client_submission_id: this.draftController ? this.draftController.getSubmissionId() : undefined,
      });
      if (this._disposed) return;

      const riskInfo = extractRiskFeedback(created);
      if (riskInfo.riskAssessment) {
        try {
          applyRiskAssessment(riskInfo.riskAssessment);
        } catch (_err) {
          // 忽略全局状态写入异常，不阻断页面紧急安全呈现
        }
      }

      if (this.draftController) this.draftController.clear();
      this.setData({
        highRiskAlert: riskInfo.isHighRisk,
        highRiskResponse: riskInfo.isHighRisk ? (riskInfo.safeResponse || DEFAULT_HIGH_RISK_RESPONSE) : "",
        highRiskBoundary: riskInfo.isHighRisk ? riskInfo.boundaryNotice : "",
        successMessage: riskInfo.isHighRisk
          ? "留言已发出，但这里不会实时处理。请优先查看上方紧急安全指引并联系现实中的支持力量。"
          : "留言已发给项目支持老师，之后在本页查看补充回复。留言不会实时处理，暂不承诺具体回复时间。遇到紧急安全情况，请优先使用紧急安全指引。",
        message: "",
        contact: "",
        riskHint: "",
        saveStatus: "已发出",
        draftRestored: false,
      });

      if (riskInfo.isHighRisk && typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
        wx.pageScrollTo({ scrollTop: 0, duration: 220 });
      }
      if (this.data.canViewHistory) {
        await this.loadOwnHistory();
      }
    } catch (error) {
      if (this._disposed) return;
      this.setData({
        errorMessage: (error && error.message) || "这次发送暂时没能成功，草稿已保留，请检查网络后再试一次。",
      });
    } finally {
      if (this.slowTimer) {
        clearTimeout(this.slowTimer);
        this.slowTimer = null;
      }
      if (!this._disposed) {
        this.setData({ submitting: false, slowSubmitting: false });
      }
    }
  },

  async withdrawRequest(event) {
    const requestId = String(
      (event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id) || ""
    ).trim();
    if (!requestId || this.data.withdrawingId || !this.data.isParticipant) return;
    if (!isLoggedIn()) {
      toastNone("请先登录后再撤回这条申请");
      return;
    }

    const confirmed = await new Promise((resolve) => {
      if (typeof wx === "undefined" || typeof wx.showModal !== "function") {
        resolve(true);
        return;
      }
      wx.showModal({
        title: "撤回这条申请",
        content: "撤回将停止这条待处理留言申请，不会删除账户数据。",
        confirmText: "确认撤回",
        cancelText: "再想想",
        success: (res) => resolve(Boolean(res && res.confirm === true)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed || this._disposed) return;

    this.setData({ withdrawingId: requestId, historyNotice: "" });
    try {
      await api.withdrawSupervisionRequest(requestId);
      if (this._disposed) return;
      toastNone("已撤回这条申请");
      this.setData({ historyNotice: "已撤回这条留言申请，状态已更新为已撤回。" });
      await this.loadOwnHistory();
    } catch (error) {
      if (this._disposed) return;
      const status = resolveErrorStatus(error);
      const code = String((error && error.code) || "");
      if (status === 409 || code === "invalid_status_transition") {
        const tip = "这条申请已被老师接单或状态已更新，正在为你刷新最新记录。";
        toastNone(tip);
        this.setData({ historyNotice: tip });
        await this.loadOwnHistory();
        return;
      }
      const msg = (error && error.message) || "暂时未能撤回这条申请，请稍后再试。";
      toastNone(msg);
      this.setData({ historyNotice: msg });
    } finally {
      if (!this._disposed) {
        this.setData({ withdrawingId: "" });
      }
    }
  },

  openEmergencyGuide() {
    wx.navigateTo({
      url: "/pages/emergency-guide/index",
      fail: () => {
        if (typeof wx !== "undefined" && typeof wx.redirectTo === "function") {
          wx.redirectTo({ url: "/pages/emergency-guide/index" });
        }
      },
    });
  },

  openStaffDashboard() {
    wx.navigateTo({ url: "/subpackages/staff/pages/researcher-dashboard/index" });
  },

  goHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
