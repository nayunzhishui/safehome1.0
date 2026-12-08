// StageHeader：纯净衬线阶段标题 + 可选副标题（保留 level 属性兼容既有调用方）。
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    level: { type: Number, value: 1 },
    title: { type: String, value: "" },
    subtitle: { type: String, value: "" },
  },
});
