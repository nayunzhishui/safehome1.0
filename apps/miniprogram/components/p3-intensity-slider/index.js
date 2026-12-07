// IntensitySlider：柔暖色阶轨 + 快捷刻度点按 + 拖拽实时浮显 + 轻触觉反馈。
function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

function buildTicks(min, max) {
  if (min === 0 && max === 10) return [0, 3, 5, 8, 10];
  if (min === 1 && max === 10) return [1, 3, 5, 8, 10];
  const span = max - min;
  if (span <= 0) return [min];
  return [min, Math.round(min + span * 0.25), Math.round(min + span * 0.5), Math.round(min + span * 0.75), max];
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    value: { type: Number, value: 0 },
    min: { type: Number, value: 0 },
    max: { type: Number, value: 10 },
    ariaLabel: { type: String, value: "" },
    unset: { type: Boolean, value: false },
    showTicks: { type: Boolean, value: true },
  },
  data: {
    percent: 0,
    bubblePercent: 10,
    level: 0,
    displayValue: 0,
    dragging: false,
    ticks: [0, 3, 5, 8, 10],
  },
  lifetimes: {
    attached() {
      this._lastVibrated = null;
      this.refresh();
    },
  },
  observers: {
    "value, min, max"() {
      this.refresh();
    },
  },
  methods: {
    refresh(overrideValue) {
      const { min, max } = this.data;
      const span = Math.max(1, max - min);
      const raw = overrideValue !== undefined ? overrideValue : this.data.value;
      const value = Math.max(min, Math.min(max, Math.round(Number(raw) || 0)));
      const percent = ((value - min) / span) * 100;
      const bubblePercent = Math.max(10, Math.min(90, percent));
      const level = Math.max(0, Math.min(10, Math.round(value)));
      this.setData({ percent, bubblePercent, level, displayValue: value, ticks: buildTicks(min, max) });
    },
    onChanging(event) {
      const value = Math.max(this.data.min, Math.min(this.data.max, Math.round(Number(event.detail.value) || 0)));
      if (this._lastVibrated !== value) {
        this._lastVibrated = value;
        vibrateLight();
      }
      this.setData({ dragging: true });
      this.refresh(value);
      this.triggerEvent("change", { value });
    },
    onCommit(event) {
      const value = Math.max(this.data.min, Math.min(this.data.max, Math.round(Number(event.detail.value) || 0)));
      this._lastVibrated = value;
      this.setData({ dragging: false });
      this.refresh(value);
      this.triggerEvent("change", { value });
      this.triggerEvent("commit", { value });
    },
    onTapTick(event) {
      const value = Math.max(this.data.min, Math.min(this.data.max, Math.round(Number(event.currentTarget.dataset.value) || 0)));
      this._lastVibrated = value;
      vibrateLight();
      this.setData({ dragging: false });
      this.refresh(value);
      this.triggerEvent("change", { value });
      this.triggerEvent("commit", { value });
    },
  },
});
