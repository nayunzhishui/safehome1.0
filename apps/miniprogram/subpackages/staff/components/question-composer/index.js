// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { evaluateOfflineRisk } = require("../../../../utils/generatedRiskRules");

function detectHighRisk(text) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  try {
    const result = evaluateOfflineRisk({ text: clean });
    return Boolean(result && (result.risk_tier === "high" || result.needs_confirmation));
  } catch (_err) {
    return false;
  }
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    value: { type: String, value: "" },
    sending: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    error: { type: String, value: "" },
    guidance: { type: String, value: "" },
  },
  data: {
    highRiskDetected: false,
  },
  observers: {
    value(next) {
      const detected = detectHighRisk(next);
      if (detected !== this.data.highRiskDetected) {
        this.setData({ highRiskDetected: detected });
      }
    },
  },
  methods: {
    onInput(event) {
      const value = String((event.detail && event.detail.value) || "");
      const detected = detectHighRisk(value);
      if (detected !== this.data.highRiskDetected) {
        this.setData({ highRiskDetected: detected });
      }
      this.triggerEvent("input", { value });
    },
    onSubmit() {
      this.triggerEvent("submit");
    },
    openEmergencyGuide() {
      wx.navigateTo({ url: "/pages/emergency-guide/index" });
    },
  },
});
