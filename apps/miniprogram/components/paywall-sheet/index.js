// B5 付费面板。只挂在三处：深度报告预览、4 周方案入口、完整短课入口。见 docs/11_商业化开发/开发框架.md 第 7.6 节。
// 紧急安全指引、紧急求助资源、人工支持这些页面，以及所有风险提示，都不能挂这个组件。
const { createSafeHomeApi } = require("../../services/api");
const { canPurchase, formatPriceYuan, getPlatform, purchase } = require("../../utils/commerce");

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
  properties: {
    show: { type: Boolean, value: false },
    skus: { type: Array, value: [] }, // GET /api/commerce/skus 的 items
    platform: { type: String, value: "" },
    source: { type: String, value: "" }, // deep_report / four_week_plan / full_courses
  },
  data: {
    purchasable: false,
    skuViews: [],
    buyingSkuId: "",
    errorMessage: "",
  },
  lifetimes: {
    attached() {
      const resolved = this.data.platform || getPlatform();
      this.setData({ purchasable: canPurchase(resolved) });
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
    show(show) {
      if (show) {
        this.setData({ errorMessage: "", buyingSkuId: "" });
      }
    },
  },
  methods: {
    async onBuy(event) {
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
