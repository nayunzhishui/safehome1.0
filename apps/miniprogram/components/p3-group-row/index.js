// GroupRow：纯净中文标题 + 可选说明 + 右侧轻方向箭头；分隔线齐左对齐（保留 icon/iconTone 属性兼容既有调用方）。
// tone="warm" 用于“紧急时先找现实帮助”暖色分组：暖棕文字与细线。
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    icon: { type: String, value: "" },
    iconTone: { type: String, value: "primary" },
    title: { type: String, value: "" },
    subtitle: { type: String, value: "" },
    tone: { type: String, value: "default" },
    showDivider: { type: Boolean, value: true },
  },
});
