// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
Component({
  options: {
    styleIsolation: "apply-shared",
  },
  properties: {
    mode: { type: String, value: "" }, // "quality" | "feedback" | "crisis" | ""
    qualityTitle: { type: String, value: "愿意再多补一句具体小事吗？" },
    qualityMessage: { type: String, value: "" },
    refineLabel: { type: String, value: "补一句" },
    submitAnywayLabel: { type: String, value: "先这样提交" },
    crisisTitle: { type: String, value: "此刻先暂停记录，安全放在第一位" },
    crisisMessage: { type: String, value: "" },
    crisisSteps: { type: Array, value: [] },
    kicker: { type: String, value: "写后即时回应" },
    quote: { type: String, value: "" },
    mirror: { type: String, value: "" },
    effort: { type: String, value: "" },
    microStep: { type: String, value: "" },
    primaryActionLabel: { type: String, value: "" },
    primaryButtonStyle: { type: String, value: "secondary" }, // "secondary" | "primary"
    secondaryActionLabel: { type: String, value: "" },
    boundaryNote: {
      type: String,
      value: "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。",
    },
  },
  methods: {
    onRefine() {
      this.triggerEvent("refine");
    },
    onSubmitAnyway() {
      this.triggerEvent("submitanyway");
    },
    onPrimaryAction() {
      this.triggerEvent("primaryaction");
    },
    onSecondaryAction() {
      this.triggerEvent("secondaryaction");
    },
    onEmergencyAction() {
      this.triggerEvent("emergency");
      if (typeof wx !== "undefined" && typeof wx.navigateTo === "function") {
        wx.navigateTo({ url: "/pages/emergency-guide/index" });
      }
    },
  },
});
