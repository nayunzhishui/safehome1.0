// B5 付费面板。只挂在三处：深度报告预览、4 周方案入口、完整短课入口。见 docs/11_商业化开发/开发框架.md 第 7.6 节。
// 紧急安全指引、紧急求助资源这些页面，以及所有风险提示，都不能挂这个组件。
// W2-04 双闸门：宿主传入 suppressed，或本地安全熔断（utils/safetyState）处于当次屏蔽 / 24h 升级 / 72h 冷却期，
// 组件内部直接短路：不渲染面板（effectiveShow=false），并拒绝任何下单点击。宿主无需自己判断，避免页面竞态漏出。
const { createSafeHomeApi } = require("../../services/api");
const { canPurchase, formatPriceYuan, getPlatform, purchase } = require("../../utils/commerce");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();

const ENTITLEMENT_LABELS = {
  deep_report: "近 30 天深度报告",
  four_week_plan: "4 周练习方案",
  full_courses: "完整短课",
};

function formatEntitlements(list) {
  if (!Array.isArray(list) || !list.length) return "";
  return list
    .map((item) => {
      const label = ENTITLEMENT_LABELS[item.type] || item.type || "";
      const days = Number(item.valid_days);
      return Number.isFinite(days) && days > 0 ? `${label}（${days} 天）` : label;
    })
    .filter(Boolean)
    .join(" · ");
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    show: { type: Boolean, value: false },
    skus: { type: Array, value: [] }, // GET /api/commerce/skus 的 items
    platform: { type: String, value: "" },
    source: { type: String, value: "" }, // deep_report / four_week_plan / full_courses
    suppressed: { type: Boolean, value: false }, // 宿主已知的风险熔断态（如服务端 risk_assessment.commerce_suppression.suppressed）
  },
  data: {
    purchasable: false,
    skuViews: [],
    buyingSkuId: "",
    errorMessage: "",
    commerceBlocked: false,
    effectiveShow: false,
  },
  lifetimes: {
    attached() {
      const resolved = this.data.platform || getPlatform();
      this.setData({ purchasable: canPurchase(resolved) });
      this.unsubscribeSafety = safetyState.subscribe(() => this.applyGate());
      this.applyGate();
    },
    detached() {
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
      this.setData({
        skuViews: list.map((item) => ({
          ...item,
          priceText: formatPriceYuan(item.price_fen),
          includesText: formatEntitlements(item.entitlements),
        })),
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
        this.setData({ commerceBlocked: blocked, effectiveShow: nextShow, buyingSkuId: blocked ? "" : this.data.buyingSkuId });
      }
      if (blocked && wanted) {
        // 通知宿主复位自身的 show 状态；面板本身已被短路，不会出现。
        this.triggerEvent("suppressed", { source: this.data.source, suppression: safetyState.getSuppression() });
        this.triggerEvent("close");
      }
    },
    async onBuy(event) {
      if (this.isBlocked()) {
        this.applyGate();
        return;
      }
      const { sku } = event.currentTarget.dataset;
      if (!sku || this.data.buyingSkuId || !this.data.purchasable) return;
      this.setData({ buyingSkuId: sku, errorMessage: "" });
      this.triggerEvent("buy", { sku_id: sku, source: this.data.source });
      try {
        const result = await purchase(api, sku);
        this.setData({ buyingSkuId: "" });
        this.triggerEvent("purchased", { sku_id: sku, source: this.data.source, result });
        this.triggerEvent("close");
      } catch (error) {
        this.setData({
          buyingSkuId: "",
          errorMessage: (error && (error.message || error.errMsg)) || "购买未完成，请稍后再试。",
        });
      }
    },
    onClose() {
      this.triggerEvent("close");
    },
  },
});
