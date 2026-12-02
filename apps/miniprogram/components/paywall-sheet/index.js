// 进阶陪伴透明说明与样图预览弹层（DEF-27 / DEF-15 / DEF-32）。
// 紧急安全指引、紧急求助资源页及所有风险提示均不得挂载此组件。
// W2-04 安全冷却双闸门：宿主传入 suppressed，或本地 safetyState 处于当次屏蔽 / 24h 升级 / 72h 冷却期时，
// 组件内部直接短路：effectiveShow=false 且拒绝任何下单点击，避免页面竞态漏出。
const { createSafeHomeApi } = require("../../services/api");
const { canPurchase, formatPriceYuan, getPlatform, purchase } = require("../../utils/commerce");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();

const ENTITLEMENT_LABELS = {
  deep_report: "个人养育压力模式图谱（已购快照永久可读）",
  four_week_plan: "松动完美专题工具包",
};

const SAMPLE_PATTERN_MAP = {
  drainSlots: [
    { rank: "01", slot: "工作日 19:30–21:00", note: "作业与考分拉扯期，紧绷最易堆高" },
    { rank: "02", slot: "睡前 21:30–22:30", note: "体力耗尽叠加内疚，易出现自责反刍" },
  ],
  stressDimensions: [
    { label: "高标准苛责与评价压力", pct: 78, tone: "high" },
    { label: "催促控制与节律拉扯", pct: 72, tone: "high" },
    { label: "情绪压抑与冲动爆发", pct: 64, tone: "mid" },
    { label: "精力透支与分工负荷", pct: 56, tone: "mid" },
    { label: "冲突冷战与修复空间", pct: 44, tone: "low" },
  ],
  effectiveCards: [
    { title: "60 秒躯体落地卡", delta: "平均降 2.4 分" },
    { title: "退半步留一句卡", delta: "平均降 1.9 分" },
  ],
  twoWeekTip: "作业前先留 5 分钟缓冲，胸口发紧超过 7 分时只说一句短句、不急着讲道理。",
};

function formatEntitlements(list) {
  if (!Array.isArray(list) || !list.length) return "";
  return list
    .map((item) => {
      if (!item || item.type === "full_courses") return "";
      const label = ENTITLEMENT_LABELS[item.type] || item.type || "";
      const days = Number(item.valid_days);
      return Number.isFinite(days) && days > 0 ? `${label}（${days} 天）` : label;
    })
    .filter(Boolean)
    .join(" · ");
}

function isSkuSaleable(item) {
  if (!item || item.on_sale === false) return false;
  if (item.price_fen === null || item.price_fen === undefined || item.price_fen === "") return false;
  const fen = Number(item.price_fen);
  return Number.isFinite(fen) && fen > 0;
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    show: { type: Boolean, value: false },
    skus: { type: Array, value: [] },
    platform: { type: String, value: "" },
    source: { type: String, value: "" },
    suppressed: { type: Boolean, value: false },
  },
  data: {
    purchasable: false,
    skuViews: [],
    saleableSkus: [],
    hasSaleableSku: false,
    buyingSkuId: "",
    errorMessage: "",
    commerceBlocked: false,
    effectiveShow: false,
    sampleMap: SAMPLE_PATTERN_MAP,
  },
  lifetimes: {
    attached() {
      this._detached = false;
      const resolved = this.data.platform || getPlatform();
      this.setData({ purchasable: canPurchase(resolved) });
      this.unsubscribeSafety = safetyState.subscribe(() => {
        if (this._detached) return;
        this.applyGate();
      });
      this.applyGate();
    },
    detached() {
      this._detached = true;
      if (this.unsubscribeSafety) this.unsubscribeSafety();
      this.unsubscribeSafety = null;
    },
  },
  observers: {
    platform(platform) {
      const resolved = platform || getPlatform();
      this.setData({ purchasable: canPurchase(resolved) });
    },
    skus(skus) {
      const list = Array.isArray(skus) ? skus : [];
      const skuViews = list.map((item) => {
        const saleable = isSkuSaleable(item);
        return {
          ...item,
          saleable,
          priceText: saleable ? formatPriceYuan(item.price_fen) : "",
          includesText: formatEntitlements(item.entitlements),
        };
      });
      const saleableSkus = skuViews.filter((item) => item.saleable);
      this.setData({
        skuViews,
        saleableSkus,
        hasSaleableSku: saleableSkus.length > 0,
      });
    },
    "show, suppressed"(show) {
      if (show) this.setData({ errorMessage: "", buyingSkuId: "" });
      this.applyGate();
    },
  },
  methods: {
    isBlocked() {
      return !!this.data.suppressed || safetyState.isCommerceSuppressed();
    },
    applyGate() {
      const blocked = this.isBlocked();
      const wanted = !!this.data.show;
      const nextShow = wanted && !blocked;
      if (blocked !== this.data.commerceBlocked || nextShow !== this.data.effectiveShow) {
        this.setData({
          commerceBlocked: blocked,
          effectiveShow: nextShow,
          buyingSkuId: blocked ? "" : this.data.buyingSkuId,
        });
      }
      if (blocked && wanted) {
        this.triggerEvent("suppressed", { source: this.data.source, suppression: safetyState.getSuppression() });
        this.triggerEvent("close");
      }
    },
    async onBuy(event) {
      if (this._detached) return;
      if (this.isBlocked()) {
        this.applyGate();
        return;
      }
      const { sku } = event.currentTarget.dataset;
      const target = (this.data.skuViews || []).find((item) => item.id === sku);
      if (!sku || !target || !target.saleable || this.data.buyingSkuId || !this.data.purchasable) return;
      this.setData({ buyingSkuId: sku, errorMessage: "" });
      this.triggerEvent("buy", { sku_id: sku, source: this.data.source });
      try {
        const result = await purchase(api, sku);
        if (this._detached) return;
        if (this.isBlocked()) {
          this.setData({ buyingSkuId: "" });
          this.applyGate();
          return;
        }
        this.setData({ buyingSkuId: "" });
        this.triggerEvent("purchased", { sku_id: sku, source: this.data.source, result });
        this.triggerEvent("close");
      } catch (error) {
        if (this._detached) return;
        const rawErrMsg = String((error && (error.errMsg || error.message)) || "");
        const isCancel = /cancel/i.test(rawErrMsg);
        const message = isCancel
          ? "已取消支付，不会产生扣款"
          : ((error && (error.message || error.errMsg)) || "购买未完成，请稍后再试。");
        this.setData({
          buyingSkuId: "",
          errorMessage: message,
        });
        if (isCancel && typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已取消支付，不会产生扣款", icon: "none" });
        }
      }
    },
    onClose() {
      this.triggerEvent("close");
    },
  },
});
