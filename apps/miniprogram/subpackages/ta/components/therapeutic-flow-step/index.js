// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
// 8 步竹节进度：已完成半透明青瓷、当前实心、未到淡色。
function progressJoints(stepNumber, stepTotal) {
  const total = Math.max(1, Number(stepTotal) || 1);
  const current = Math.max(1, Math.min(total, Number(stepNumber) || 1));
  return Array.from({ length: total }, (_item, index) => (index + 1 < current ? "done" : index + 1 === current ? "current" : "upcoming"));
}

function dateText(value) {
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${Number(matched[2])}月${Number(matched[3])}日` : "";
}

const STOP_CONDITION_PRESETS = [
  { id: "tired", label: "太累就改天", text: "如果今天太累或精力透支，就先停下来改天再试。" },
  { id: "resist", label: "孩子抵触就先停", text: "如果孩子明显抵触或气氛变紧，就先停下来不勉强。" },
  { id: "emotion", label: "情绪上来先缓一缓", text: "如果自己情绪突然上来或心里发紧，就先停下来缓一缓。" },
];

const SUMMARY_EDIT_STEPS = [
  { step: "issue", label: "修改我的议题" },
  { step: "recent_event", label: "修改最近经历" },
  { step: "resources", label: "修改例外资源" },
  { step: "sharing", label: "调整共享范围" },
];

Component({
  options: { styleIsolation: "apply-shared", multipleSlots: true },
  data: {
    reminderOptions: ["不提醒", "仅站内提醒", "微信订阅提醒"],
    joints: progressJoints(1, 8),
    plannedDateText: "",
    stopConditionPresets: STOP_CONDITION_PRESETS,
    summaryEditSteps: SUMMARY_EDIT_STEPS,
  },
  observers: {
    "stepNumber, stepTotal"(stepNumber, stepTotal) {
      this.setData({ joints: progressJoints(stepNumber, stepTotal) });
    },
    "actionPlan.plannedDate"(plannedDate) {
      this.setData({ plannedDateText: dateText(plannedDate) });
    },
  },
  properties: {
    ui2: { type: Boolean, value: false },
    stepNumber: { type: Number, value: 1 },
    stepTotal: { type: Number, value: 8 },
    eyebrow: { type: String, value: "协作式阶段性评估" },
    title: { type: String, value: "" },
    description: { type: String, value: "" },
    prompt: { type: String, value: "" },
    placeholder: { type: String, value: "只写你愿意记录的部分，可以稍后修改。" },
    mode: { type: String, value: "text" },
    value: { type: String, value: "" },
    selected: { type: String, value: "" },
    options: { type: Array, value: [] },
    originalText: { type: String, value: "" },
    systemText: { type: String, value: "" },
    summaryScopeText: { type: String, value: "" },
    feedbackTitle: { type: String, value: "" },
    feedbackContent: { type: String, value: "" },
    feedbackLayerLabel: { type: String, value: "" },
    actionPlan: { type: Object, value: {} },
    nextLabel: { type: String, value: "保存并继续" },
    saveStatus: { type: String, value: "尚未填写" },
    loading: { type: Boolean, value: false },
    saving: { type: Boolean, value: false },
    offline: { type: Boolean, value: false },
    stateKind: { type: String, value: "" },
    stateTitle: { type: String, value: "" },
    stateDescription: { type: String, value: "" },
    canContinue: { type: Boolean, value: true },
    notice: { type: String, value: "" },
    embedded: { type: Boolean, value: false },
  },
  methods: {
    handleInput(event) {
      this.triggerEvent("valuechange", { value: event.detail.value });
    },
    handleOption(event) {
      this.triggerEvent("optionchange", { value: event.detail.value || event.currentTarget.dataset.value });
    },
    handleActionInput(event) {
      this.triggerEvent("actionchange", {
        field: event.detail.field || event.currentTarget.dataset.field,
        value: event.detail.value,
      });
    },
    handleStopPresetTap(event) {
      const text = (event.currentTarget.dataset && event.currentTarget.dataset.text) || "";
      if (!text) return;
      try {
        if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
          wx.vibrateShort({ type: "light" });
        }
      } catch (_err) {
        // ignore
      }
      this.triggerEvent("actionchange", { field: "stopCondition", value: text });
    },
    handleReminderMode(event) {
      const modes = ["none", "in_app", "wechat_subscription"];
      this.triggerEvent("actionchange", {
        field: "reminderMode",
        value: modes[Number(event.detail.value)] || "none",
      });
    },
    handleActionConfirmation() {
      try {
        if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
          wx.vibrateShort({ type: "light" });
        }
      } catch (_err) {
        // ignore
      }
      this.triggerEvent("actionchange", {
        field: "confirmed",
        value: !this.data.actionPlan.confirmed,
      });
    },
    handleEditStep(event) {
      const step = (event.detail && event.detail.step)
        || (event.currentTarget.dataset && event.currentTarget.dataset.step)
        || "issue";
      this.triggerEvent("editstep", { step });
    },
    handleContinue() {
      this.triggerEvent("continue");
    },
    handleRetry() {
      this.triggerEvent("retry");
    },
    handleBack() {
      this.triggerEvent("back");
    },
  },
});
