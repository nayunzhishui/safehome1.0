// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
function extractStarter(prompt, goodExample) {
  const source = String(prompt || "").trim();
  const quoted = source.match(/[“「]([^”」]{4,40})[”」]/);
  if (quoted && quoted[1]) return quoted[1].replace(/[…\.。]+$/, "");
  const example = String(goodExample || "").trim();
  if (example) {
    const firstClause = example.split(/[，。！？；\n]/)[0] || example;
    return firstClause.slice(0, 24);
  }
  return source.slice(0, 24);
}

Component({
  options: {
    styleIsolation: "apply-shared",
  },
  properties: {
    explainerId: { type: String, value: "" },
    videoUrl: { type: String, value: "" },
    posterUrl: { type: String, value: "" },
    title: { type: String, value: "伴随导览短片" },
    durationLabel: { type: String, value: "约 1 分钟" },
    writingPrompt: { type: String, value: "" },
    steps: { type: Array, value: [] },
    vagueExample: { type: String, value: "" },
    goodExample: { type: String, value: "" },
    dismissLabel: { type: String, value: "已了解，开始写" },
    defaultExpanded: { type: Boolean, value: false },
  },
  data: {
    expanded: false,
    videoFailed: false,
  },
  lifetimes: {
    attached() {
      if (this.properties.defaultExpanded) {
        this.setData({ expanded: true });
      }
    },
  },
  observers: {
    videoUrl() {
      if (this.data.videoFailed) {
        this.setData({ videoFailed: false });
      }
    },
  },
  methods: {
    toggle() {
      const next = !this.data.expanded;
      this.setData({ expanded: next });
      this.triggerEvent("toggle", { expanded: next, explainerId: this.properties.explainerId });
    },
    onVideoError() {
      this.setData({ videoFailed: true });
    },
    onUseStarter() {
      const text = extractStarter(this.properties.writingPrompt, this.properties.goodExample);
      if (!text) return;
      try {
        if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
          wx.vibrateShort({ type: "light" });
        }
      } catch (error) {}
      this.triggerEvent("usestarter", {
        text,
        goodExample: this.properties.goodExample,
        writingPrompt: this.properties.writingPrompt,
        explainerId: this.properties.explainerId,
      });
      if (typeof wx !== "undefined" && typeof wx.setClipboardData === "function") {
        wx.setClipboardData({
          data: text,
          success: () => {
            if (typeof wx.showToast === "function") {
              wx.showToast({ title: "已复制开头，贴到输入框就能接着写", icon: "none" });
            }
          },
        });
      }
      this.setData({ expanded: false });
    },
    onDismiss() {
      this.setData({ expanded: false });
      this.triggerEvent("ready", { explainerId: this.properties.explainerId });
    },
  },
});
