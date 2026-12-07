// Author: Antigravity | Date: 2026-12-08 | Tool created by Antigravity
// 博物学手账双环圆形橡皮印章：外实环 + 内虚环 + 微倾角，支持 celadon / clay / amber 三色与 md / sm 两档尺寸。

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    text: { type: String, value: "" },
    subtext: { type: String, value: "" },
    tone: { type: String, value: "celadon" }, // "celadon" | "clay" | "amber"
    size: { type: String, value: "md" }, // "md" (124rpx) | "sm" (110rpx)
    ariaLabel: { type: String, value: "" },
  },
});
