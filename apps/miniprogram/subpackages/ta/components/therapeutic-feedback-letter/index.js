// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    layerLabel: { type: String, value: "" },
    title: { type: String, value: "" },
    content: { type: String, value: "" },
    allowCopy: { type: Boolean, value: true },
  },
  methods: {
    copyLetter() {
      const parts = [
        this.properties.title ? `【${this.properties.title}】` : "",
        this.properties.layerLabel || "",
        this.properties.content || "",
      ].filter(Boolean);
      const payload = parts.join("\n\n").trim();
      if (!payload) return;
      try {
        if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
          wx.vibrateShort({ type: "light" });
        }
      } catch (_err) {
        // ignore
      }
      if (typeof wx !== "undefined" && typeof wx.setClipboardData === "function") {
        wx.setClipboardData({
          data: payload,
          success: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "已复制反馈信，可粘贴到备忘录保存", icon: "none" });
            }
          },
          fail: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "复制失败，请长按正文手动复制", icon: "none" });
            }
          },
        });
      }
    },
  },
});
