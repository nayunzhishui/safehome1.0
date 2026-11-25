// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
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
    onDismiss() {
      this.setData({ expanded: false });
      this.triggerEvent("ready", { explainerId: this.properties.explainerId });
    },
  },
});
