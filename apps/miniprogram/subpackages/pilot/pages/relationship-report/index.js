// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createPilotApi } = require("../../services/pilotApi");
const { getAuthUser, isLoggedIn, requireLogin } = require("../../../../utils/authGuard");
const { reportStatusLabel } = require("../../../../utils/relationshipStatus.generated");
const { wrapText, drawAndExportLongImage } = require("../../../../utils/longImage");
const { getUiThemeClass } = require("../../../../utils/uiTheme");

const api = createPilotApi();
const ALLOWED_ROLES = ["parent", "student", "researcher", "supervisor", "admin"];
const FEEDBACK_LABELS = {
  matches: "符合",
  does_not_match: "不符合",
  uncertain: "不确定",
};

function bandText(zScore) {
  const z = Number(zScore);
  if (!Number.isFinite(z)) return "位置待核对";
  if (z >= 1) return "高于平均";
  if (z >= 0.5) return "略高于平均";
  if (z > -0.5) return "接近平均";
  if (z > -1) return "略低于平均";
  return "低于平均";
}

function radarRows(report) {
  const dimensionLabels = Object.fromEntries(
    (report.dimensions || []).map((row) => [row.code || row.key, row.label || row.code || row.key]),
  );
  return (report.radar_features || []).map((row) => ({
    ...row,
    label: dimensionLabels[row.code] || row.code,
    valueText: Number(row.z_score).toFixed(2),
    bandText: bandText(row.z_score),
    style: `width:${Math.max(8, Math.min(100, (Number(row.z_score) + 2) * 25))}%;`,
  }));
}

function statusSteps(status) {
  const confirmed = ["confirmed", "sent", "updated"].includes(status);
  const sent = ["sent", "updated"].includes(status);
  return [
    { key: "generated", label: "已生成", state: "complete" },
    { key: "confirmed", label: "已确认", state: confirmed ? "complete" : "upcoming" },
    { key: "sent", label: sent && status === "updated" ? "已更新" : "已发送", state: sent ? "complete" : "upcoming" },
  ];
}

function mechanismCards(report, feedbackRows) {
  const feedbackMap = Object.fromEntries((feedbackRows || []).map((row) => [Number(row.hypothesis_index), row.response]));
  const hypotheses = (((report.four_layer_profile || {}).mechanism || {}).hypotheses || []);
  return hypotheses.map((text, index) => ({
    index,
    text,
    response: feedbackMap[index] || "",
    responseText: FEEDBACK_LABELS[feedbackMap[index]] || "尚未核对",
  }));
}

Page({
  data: {
    uiThemeClass: getUiThemeClass(),
    id: "",
    loading: true,
    needsLogin: false,
    roleBlocked: false,
    errorMessage: "",
    record: null,
    report: null,
    deliveryPending: false,
    isStageFeedback: false,
    radarRows: [],
    statusText: "",
    generatedAtText: "",
    statusSteps: [],
    attentionNotice: "",
    mechanismCards: [],
    feedbackSavingIndex: -1,
    shareCanvasHeight: 1800,
    exporting: false,
    reportEvaluation: "",
    reportEvaluationSaving: false,
  },

  async onLoad(options = {}) {
    this._entryOptions = options || {};
    const id = decodeURIComponent(options.id || "");
    this.setData({ uiThemeClass: getUiThemeClass(), id });
    const redirectUrl = id
      ? `/subpackages/pilot/pages/relationship-report/index?id=${encodeURIComponent(id)}`
      : "/subpackages/pilot/pages/relationship-report/index";
    if (!requireLogin({ redirectUrl })) {
      this.setData({ loading: false, needsLogin: true, roleBlocked: false, errorMessage: "" });
      return;
    }
    this.setData({ needsLogin: false });
    const user = getAuthUser();
    const showcase = await api.getShowcaseAccess().catch(() => ({ enabled: false }));
    if (!showcase.enabled && (!user || !ALLOWED_ROLES.includes(user.role))) {
      this.setData({ loading: false, roleBlocked: true, errorMessage: "" });
      return;
    }
    return this.loadReport();
  },

  onShow() {
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (!isLoggedIn()) {
      this.setData({ loading: false, needsLogin: true, roleBlocked: false, errorMessage: "" });
      return;
    }
    if (this.data.needsLogin) {
      this.setData({ needsLogin: false });
      this.onLoad(this._entryOptions || {});
    }
  },

  goLogin() {
    const id = this.data.id || "";
    const redirectUrl = id
      ? `/subpackages/pilot/pages/relationship-report/index?id=${encodeURIComponent(id)}`
      : "/subpackages/pilot/pages/relationship-report/index";
    requireLogin({ redirectUrl });
  },

  async loadReport() {
    if (!this.data.id) {
      this.setData({ loading: false, errorMessage: "缺少阶段性报告编号，请从消息或试点主页重新进入。" });
      return;
    }
    this.setData({ loading: true, errorMessage: "" });
    try {
      const record = await api.getRelationshipReport(this.data.id);
      if (record.delivery_pending) {
        this.setData({
          loading: false,
          record,
          report: record.report,
          deliveryPending: true,
          statusText: reportStatusLabel(record.status),
          statusSteps: statusSteps(record.status),
        });
        return;
      }
      const canShowProfile = ["confirmed", "sent", "updated"].includes(record.status);
      const report = {
        ...record.report,
        visible_profile_name: canShowProfile ? record.report.profile_name : "阶段性解释正在人工复核",
      };
      let attentionNotice = "";
      if (report.interpretation_status === "outlier") {
        attentionNotice = "本次位置与已有群体样本差异较大，暂不使用明确画像名，请优先结合你的真实经历人工核对。";
      } else if (report.interpretation_status === "low_confidence") {
        attentionNotice = "本次画像置信度较低，暂不把分数归纳成固定结论。";
      }
      this.setData({
        loading: false,
        record,
        report,
        deliveryPending: false,
        isStageFeedback: String(report.version || "").includes("stage-feedback"),
        generatedAtText: String(report.generated_at || "").slice(0, 16).replace("T", " "),
        radarRows: radarRows(report),
        statusText: reportStatusLabel(record.status),
        statusSteps: statusSteps(record.status),
        attentionNotice,
        mechanismCards: mechanismCards(report, record.hypothesis_feedback),
      });
    } catch (error) {
      this.setData({ loading: false, errorMessage: error.message || "报告暂时无法读取。" });
    }
  },

  async saveHypothesisFeedback(event) {
    const index = Number(event.currentTarget.dataset.index);
    const response = event.currentTarget.dataset.response;
    if (!Number.isInteger(index) || this.data.feedbackSavingIndex >= 0) return;
    this.setData({ feedbackSavingIndex: index });
    try {
      await api.saveRelationshipHypothesisFeedback(this.data.id, index, response);
      const mechanismCards = this.data.mechanismCards.map((item) => (
        item.index === index ? { ...item, response, responseText: FEEDBACK_LABELS[response] } : item
      ));
      this.setData({ mechanismCards });
      wx.showToast({ title: "已保存你的核对", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message || "暂时没能保存", icon: "none" });
    } finally {
      this.setData({ feedbackSavingIndex: -1 });
    }
  },

  async submitReportEvaluation(event) {
    const evaluation = event.detail.evaluation;
    if (!this.data.record || this.data.reportEvaluationSaving) return;
    this.setData({ reportEvaluationSaving: true });
    try {
      await api.createFeedbackLedgerEntry({
        source_type: "stage_report",
        source_id: this.data.record.id,
        content_version: (this.data.report && this.data.report.version) || this.data.record.id,
        evaluation,
        idempotency_key: `stage-report:${this.data.record.id}:${Date.now()}`,
      });
      this.setData({ reportEvaluation: evaluation });
      wx.showToast({ title: evaluation === "uncomfortable" ? "已记录并等待人工复核" : "已记录你的核对", icon: "none" });
    } catch (error) {
      wx.showToast({ title: error.message || "暂时没能保存", icon: "none" });
    } finally {
      this.setData({ reportEvaluationSaving: false });
    }
  },

  drawLongImage() {
    const report = this.data.report;
    if (!report) return;
    const blocks = [
      { title: "阶段性位置", lines: wrapText(report.visible_profile_name, 24) },
      {
        title: this.data.isStageFeedback ? "阶段陪伴反馈" : "怎样理解",
        lines: wrapText(report.profile_description, 28).concat(wrapText(report.personalized_interpretation, 28)),
      },
      {
        title: "可以带去讨论的问题",
        lines: (report.suggested_assessment_questions || []).flatMap((item, index) => wrapText(`${index + 1}. ${item}`, 28)),
      },
      {
        title: "建议的探索任务",
        lines: (report.recommended_project_tasks || []).flatMap((item) => wrapText(`— ${item}`, 28)),
      },
      { title: "边界说明", lines: wrapText(report.boundary_notice, 28) },
    ];
    drawAndExportLongImage({
      context: this,
      canvasId: "reportShareCanvas",
      headerKicker: "心安处｜关系探索",
      title: report.title || "阶段性关系探索报告",
      subtitle: this.data.statusText,
      blocks,
      footnote: "本长图不含模型中心、内部字段或研究备注",
      minHeight: 1500,
      onHeight: (height, done) => this.setData({ shareCanvasHeight: height, exporting: true }, done),
      onSuccess: () => {
        this.setData({ exporting: false });
        api.trackProductEvent("relationship_report_downloaded", {
          action: "long_image",
          stage: "report",
          status: "success",
          source: "report",
        }).catch(() => {});
      },
      onFail: () => {
        this.setData({ exporting: false });
        wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" });
      },
    });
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

  goHome() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
