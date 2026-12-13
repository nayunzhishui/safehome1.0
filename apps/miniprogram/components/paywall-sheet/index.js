// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../services/api");
const { canPurchase, formatPriceYuan, getPlatform, purchase } = require("../../utils/commerce");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();
const ENT_L = { deep_report: "个人养育压力模式图谱（已购快照永久可读）", four_week_plan: "松动完美专题工具包" };
const SAMPLE = {
  drainSlots: [
    { key: "morning", label: "早晨 6–9", pct: 42, tone: "mid", note: "出门洗漱赶时间" },
    { key: "daytime", label: "白天 9–17", pct: 24, tone: "calm", note: "班群消息偶发紧绷" },
    { key: "evening", label: "傍晚 17–20", pct: 68, tone: "mid", note: "接送晚饭节奏偏紧" },
    { key: "night", label: "晚上 20–23", pct: 100, tone: "high", note: "作业与睡前拉扯高发" },
    { key: "late_night", label: "深夜 23–6", pct: 36, tone: "mid", note: "独处复盘易自责" },
  ],
  stressDimensions: [
    { label: "高标准苛责与评价压力", pct: 28, prevPct: 32, tone: "high" },
    { label: "催促控制与节律拉扯", pct: 24, prevPct: 22, tone: "mid" },
    { label: "情绪压抑与冲动爆发", pct: 20, prevPct: 22, tone: "mid" },
    { label: "精力透支与分工负荷", pct: 16, prevPct: 14, tone: "mid" },
    { label: "冲突冷战与修复空间", pct: 12, prevPct: 10, tone: "low" },
  ],
  effectiveCards: [{ title: "60 秒躯体落地卡", delta: "中位降 2.4 分" }, { title: "退半步留一句卡", delta: "中位降 1.9 分" }],
  twoWeekTip: "作业前先留 5 分钟缓冲，胸口发紧超过 7 分时只说一句短句、不急着讲道理。",
};

const fmtEnts = (a) => (Array.isArray(a) ? a.map((it) => {
  if (!it || it.type === "full_courses") return "";
  const lb = ENT_L[it.type] || it.type || "", d = +it.valid_days;
  return Number.isFinite(d) && d > 0 ? `${lb}（${d} 天）` : lb;
}).filter(Boolean).join("、") : "");
const isSale = (it) => Boolean(it && it.on_sale !== false && it.price_fen != null && it.price_fen !== "" && Number.isFinite(+it.price_fen) && +it.price_fen > 0);

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    show: { type: Boolean, value: false }, skus: { type: Array, value: [] },
    platform: { type: String, value: "" }, source: { type: String, value: "" }, suppressed: { type: Boolean, value: false },
  },
  data: {
    purchasable: false, saleableSkus: [], hasSaleableSku: false,
    buyingSkuId: "", errorMessage: "", commerceBlocked: false, effectiveShow: false, sampleMap: SAMPLE,
  },
  lifetimes: {
    attached() {
      this._detached = false;
      this.setData({ purchasable: canPurchase(this.data.platform || getPlatform()) });
      this.unsub = safetyState.subscribe(() => { if (!this._detached) this.applyGate(); });
      this.applyGate();
    },
    detached() { this._detached = true; if (this.unsub) this.unsub(); this.unsub = null; },
  },
  observers: {
    platform(p) { this.setData({ purchasable: canPurchase(p || getPlatform()) }); },
    skus(skus) {
      const views = (Array.isArray(skus) ? skus : []).map((it) => {
        const s = isSale(it);
        return { ...it, saleable: s, priceText: s ? formatPriceYuan(it.price_fen) : "", includesText: fmtEnts(it.entitlements) };
      });
      this._views = views;
      const saleableSkus = views.filter((it) => it.saleable);
      this.setData({ saleableSkus, hasSaleableSku: saleableSkus.length > 0 });
    },
    "show, suppressed"(show) { if (show) this.setData({ errorMessage: "", buyingSkuId: "" }); this.applyGate(); },
  },
  methods: {
    isBlocked() { return !!this.data.suppressed || safetyState.isCommerceSuppressed(); },
    applyGate() {
      const b = this.isBlocked(), w = !!this.data.show, next = w && !b;
      if (b !== this.data.commerceBlocked || next !== this.data.effectiveShow) {
        this.setData({ commerceBlocked: b, effectiveShow: next, buyingSkuId: b ? "" : this.data.buyingSkuId });
      }
      if (b && w) { this.triggerEvent("suppressed", { source: this.data.source, suppression: safetyState.getSuppression() }); this.triggerEvent("close"); }
    },
    async onBuy(e) {
      if (this._detached) return;
      if (this.isBlocked()) { this.applyGate(); return; }
      const { sku } = e.currentTarget.dataset;
      const hit = (this._views || this.data.saleableSkus || []).find((it) => it.id === sku);
      if (!sku || !hit || !hit.saleable || this.data.buyingSkuId || !this.data.purchasable) return;
      this.setData({ buyingSkuId: sku, errorMessage: "" });
      this.triggerEvent("buy", { sku_id: sku, source: this.data.source });
      try {
        const result = await purchase(api, sku);
        if (this._detached) return;
        if (this.isBlocked()) { this.setData({ buyingSkuId: "" }); this.applyGate(); return; }
        this.setData({ buyingSkuId: "" });
        this.triggerEvent("purchased", { sku_id: sku, source: this.data.source, result });
        this.triggerEvent("close");
      } catch (err) {
        if (this._detached) return;
        const cancel = /cancel/i.test(String((err && (err.errMsg || err.message)) || ""));
        this.setData({ buyingSkuId: "", errorMessage: cancel ? "已取消支付，不会产生扣款" : ((err && (err.message || err.errMsg)) || "购买未完成，请稍后再试。") });
        if (cancel && typeof wx !== "undefined" && wx.showToast) wx.showToast({ title: "已取消支付，不会产生扣款", icon: "none" });
      }
    },
    onClose() { this.triggerEvent("close"); },
  },
});
