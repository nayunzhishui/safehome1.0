// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");
const { isLoggedIn } = require("../../../../utils/authGuard");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createStaffApi();

const QUICK_PROMPTS = [
  "写作业又僵住了怎么收场",
  "忍不住发火后怎么修复",
  "今晚怎么稳住自己的焦虑",
];

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    loading: true,
    needsLogin: false,
    sending: false,
    enabled: false,
    consented: false,
    sessionId: "",
    question: "",
    messages: [],
    error: "",
    unavailableMessage: "温柔整理助手当前暂未开放。你可以先使用首页 3 分钟微动作卡、情绪日记，或前往人工支持给老师留言。",
    focus: "support",
    quickPrompts: QUICK_PROMPTS,
    eyebrow: "温柔整理小空间",
    title: "把眼前的事理一理",
    subtitle: "",
    boundary: "这里的整理仅基于已审核的日常减压与亲子沟通资料，帮助理清思路，不能替代面诊评估、心理咨询或紧急安全帮助。",
  },

  onLoad(options = {}) {
    const focus = options.focus === "rag" ? "rag" : "support";
    const isRag = focus === "rag";
    this.setData({
      uiThemeClass: getUiThemeClass(),
      focus,
      eyebrow: isRag ? "已审核资料速查" : "温柔整理小空间",
      title: isRag ? "从已审核资料里找思路" : "把眼前的事理一理",
      subtitle: "",
    });
    wx.setNavigationBarTitle({ title: isRag ? "资料整理助手" : "把眼前的事理一理" });
    if (!isLoggedIn()) {
      this.setData({ loading: false, needsLogin: true });
      const redirect = encodeURIComponent(`/subpackages/staff/pages/support-assistant/index?focus=${focus}`);
      wx.redirectTo({
        url: `/subpackages/tools/pages/login/index?redirect=${redirect}`,
      });
      return;
    }
    this.setData({ needsLogin: false });
    this.loadStatus();
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (!isLoggedIn()) {
      this.setData({ loading: false, needsLogin: true });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      this.loadStatus();
    }
  },

  goLogin() {
    const focus = this.data.focus === "rag" ? "rag" : "support";
    const redirect = encodeURIComponent(`/subpackages/staff/pages/support-assistant/index?focus=${focus}`);
    wx.navigateTo({
      url: `/subpackages/tools/pages/login/index?redirect=${redirect}`,
    });
  },

  async loadStatus() {
    this.setData({ loading: true, error: "" });
    try {
      const config = await api.getAiQaConfig();
      const participant = config.participant_use_case_policy || {};
      const capability = config.capability || {};
      const simulated = capability.response_origin === "synthetic_simulation";
      this.setData({
        loading: false,
        enabled: Boolean(config.participant_enabled),
        eyebrow: simulated ? "体验整理演示" : this.data.eyebrow,
        subtitle: simulated
          ? "当前处于受控体验模式，仅结合本地已审核练习资料为你梳理参考步骤。"
          : "",
        boundary: participant.boundary_notice || this.data.boundary,
      });
    } catch (error) {
      const isUnavailable = Boolean(
        error && (
          error.code === "not_found"
          || Number(error.status) === 404
          || Number(error.statusCode) === 404
        )
      );
      if (isUnavailable) {
        this.setData({
          loading: false,
          enabled: false,
          error: "",
          unavailableMessage: "温柔整理助手当前暂未开放。你可以先使用首页 3 分钟微动作卡、情绪日记，或前往人工支持给老师留言。",
        });
        return;
      }
      this.setData({
        loading: false,
        error: (error && error.message) || "支持性整理状态暂时未能读取，请稍后重试。",
      });
    }
  },

  async enableConsent() {
    if (this.data.sending) return;
    this.setData({ sending: true, error: "" });
    try {
      await api.createConsent({
        consent_type: "ai_assistance",
        consent_version: "2026.07-consent-v2",
        agreed: true,
      });
      this.setData({ consented: true });
      wx.showToast({ title: "已了解约定", icon: "success" });
    } catch (error) {
      this.setData({ error: error.message || "本次选择暂时未能保存，请稍后重试。" });
    } finally {
      this.setData({ sending: false });
    }
  },

  pickQuickPrompt(event) {
    const prompt = String(event.currentTarget.dataset.prompt || "").trim();
    if (!prompt || this.data.sending) return;
    this.setData({ question: prompt, error: "" });
  },

  onQuestionInput(event) {
    this.setData({ question: String((event.detail && event.detail.value) || "").slice(0, 1000) });
  },

  async ensureSession() {
    if (this.data.sessionId) return this.data.sessionId;
    const session = await api.createAiQaSession({
      use_case_id: "participant_support_navigation",
    });
    this.setData({ sessionId: session.id });
    return session.id;
  },

  async sendQuestion() {
    const question = this.data.question.trim();
    if (!question || this.data.sending) return;
    if (!this.data.consented) {
      this.setData({ error: "请先了解上方使用小约定后再开始整理。" });
      return;
    }
    this.setData({ sending: true, error: "" });
    try {
      const sessionId = await this.ensureSession();
      const result = await api.sendAiQaMessage(sessionId, { text: question });
      const answer = result.message || {};
      this.setData({
        question: "",
        messages: [
          ...this.data.messages,
          { id: `q-${Date.now()}`, role: "user", content: question },
          {
            id: answer.id || `a-${Date.now()}`,
            role: "assistant",
            content: answer.content || "手头已审核的资料里暂时没有刚好贴合这一句的建议，也可以点下方找真人支持老师聊聊。",
            citations: answer.citations || [],
          },
        ],
      });
    } catch (error) {
      this.setData({
        error: error.message || "刚才没能发出去，请稍后再试一次。",
      });
    } finally {
      this.setData({ sending: false });
    }
  },

  openSupervision() {
    wx.navigateTo({ url: "/subpackages/staff/pages/supervision/index" });
  },

  goHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
