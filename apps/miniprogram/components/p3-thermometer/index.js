const TICKS = Array.from({ length: 10 }, (_, i) => ({
  value: i + 1,
  position: `calc(80rpx + (100% - 108rpx) * ${Math.round((i / 9) * 10000) / 10000})`,
}));
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const rpxRatio = () => {
  try {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    return Number(info && info.windowWidth) > 0 ? info.windowWidth / 750 : 0.5;
  } catch (e) { return 0.5; }
};

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    value: { type: Number, value: 0 },
    interactive: { type: Boolean, value: true },
    ariaLabel: { type: String, value: "情绪温度计" },
  },
  data: { ticks: TICKS, mercuryWidth: "", markerLeft: "", dragging: false },
  lifetimes: {
    attached() {
      this._rpx = rpxRatio();
      this._last = Math.round(Number(this.data.value) || 0);
      this.refresh();
      this.measure();
    },
  },
  observers: {
    value(v) { this._last = Math.max(0, Math.min(10, Math.round(Number(v) || 0))); this.refresh(); },
  },
  methods: {
    refresh() {
      const v = Math.max(0, Math.min(10, Math.round(Number(this.data.value) || 0)));
      if (!v) return this.setData({ mercuryWidth: "", markerLeft: "" });
      const f = Math.round(((v - 1) / 9) * 10000) / 10000;
      this.setData({
        mercuryWidth: `calc(32rpx + (100% - 108rpx) * ${f})`,
        markerLeft: `calc(56rpx + (100% - 108rpx) * ${f})`,
      });
    },
    measure(cb) {
      if (typeof wx === "undefined" || !wx.createSelectorQuery) return cb && cb(this._rect || null);
      wx.createSelectorQuery().in(this).select(".thermo").boundingClientRect((r) => {
        if (r && r.width > 0) this._rect = r;
        if (cb) cb(this._rect || null);
      }).exec();
    },
    stepAt(x) {
      const r = this._rect;
      if (!r || !r.width || !Number.isFinite(x)) return null;
      const ratio = this._rpx || rpxRatio();
      return Math.max(1, Math.min(10, Math.round(((x - (r.left + 80 * ratio)) / Math.max(1, r.width - 108 * ratio)) * 9) + 1));
    },
    emit(v) {
      if (!Number.isInteger(v) || v < 1 || v > 10 || v === this._last) return;
      this._last = v;
      vibe();
      this.triggerEvent("pick", { value: v });
    },
    onTouchStart(e) {
      if (!this.data.interactive) return;
      const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
      const x = t && Number(t.clientX);
      this.setData({ dragging: true });
      this.measure(() => { const v = this.stepAt(x); if (v !== null) this.emit(v); });
    },
    onTouchMove(e) {
      if (!this.data.interactive) return;
      const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
      const v = this.stepAt(t && Number(t.clientX));
      if (v !== null) this.emit(v);
    },
    onTouchEnd() { if (this.data.dragging) this.setData({ dragging: false }); },
    pick(e) {
      if (!this.data.interactive) return;
      const v = Number(e.currentTarget.dataset.value);
      if (v >= 1 && v <= 10) {
        if (v !== this._last) { this._last = v; vibe(); }
        this.triggerEvent("pick", { value: v });
      }
    },
  },
});
