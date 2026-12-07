// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    value: { type: String, value: "" },
    label: { type: String, value: "" },
    description: { type: String, value: "" },
    selected: { type: Boolean, value: false },
  },
  methods: {
    handleTap() {
      try {
        if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
          wx.vibrateShort({ type: "light" });
        }
      } catch (_err) {
        // 忽略受限环境震动异常
      }
      this.triggerEvent("change", { value: this.properties.value });
    },
  },
});
