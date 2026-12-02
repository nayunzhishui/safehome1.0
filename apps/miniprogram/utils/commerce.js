// B5 付费的前端工具。见 docs/11_商业化开发/开发框架.md 第 7 节。
// 只有安卓显示购买按钮；iOS 和电脑端不显示，也不写引导去别处付款的话。
const safetyState = require("./safetyState");

const MAX_POLL_ATTEMPTS = 5;
const POLL_DELAY_MS = 400;

function getPlatform() {
  try {
    const info = typeof wx.getDeviceInfo === "function" ? wx.getDeviceInfo() : wx.getSystemInfoSync();
    return String((info && info.platform) || "").toLowerCase();
  } catch (error) {
    return "";
  }
}

function canPurchase(platform) {
  return String(platform || "").toLowerCase() === "android";
}

function formatPriceYuan(priceFen) {
  const fen = Number(priceFen);
  if (!Number.isFinite(fen) || fen <= 0) return "";
  const yuan = fen / 100;
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function requestWechatVirtualPayment(payment) {
  return new Promise((resolve, reject) => {
    if (typeof wx.requestVirtualPayment !== "function") {
      reject({ code: "virtual_payment_unavailable", message: "当前微信版本暂不支持虚拟支付。" });
      return;
    }
    wx.requestVirtualPayment({
      signData: payment.signData,
      paySig: payment.paySig,
      signature: payment.signature,
      mode: payment.mode || "short_series_goods",
      success: resolve,
      fail: (err) => {
        const raw = String((err && err.errMsg) || "");
        const cancelled = /cancel/i.test(raw);
        reject({
          code: cancelled ? "payment_cancelled" : "virtual_payment_failed",
          message: cancelled ? "你已取消本次支付。" : "微信支付未完成，请稍后重试。",
          detail: err,
        });
      },
    });
  });
}

async function pollOrderDelivered(api, orderId) {
  let latest = null;
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    latest = await api.getCommerceOrder(orderId);
    if (latest && latest.order && latest.order.status === "delivered") {
      return latest;
    }
    if (attempt < MAX_POLL_ATTEMPTS - 1) {
      await sleep(POLL_DELAY_MS);
    }
  }
  const error = new Error("支付已完成，权益正在发放中，请稍后刷新查看。");
  error.code = "delivery_pending";
  error.orderResult = latest;
  throw error;
}

async function purchase(api, skuId) {
  if (safetyState && typeof safetyState.isCommerceSuppressed === "function" && safetyState.isCommerceSuppressed()) {
    const err = new Error("当前处于安全冷静期，已暂停付费功能。");
    err.code = "commerce_suppressed";
    throw err;
  }
  if (!api || typeof api.createCommerceOrder !== "function") {
    throw new Error("支付接口尚未初始化。");
  }
  const platform = getPlatform();
  const created = await api.createCommerceOrder({ sku_id: skuId, platform });
  const orderId = created && created.order_id;
  const payment = (created && created.payment) || {};
  if (!orderId) {
    throw new Error("订单创建失败，请稍后再试。");
  }

  if (payment.provider === "mock") {
    await api.mockPayCommerceOrder(orderId);
  } else if (payment.provider === "wechat_virtual") {
    await requestWechatVirtualPayment(payment);
  } else if (created.status !== "delivered") {
    throw new Error("当前支付方式暂不可用。");
  }

  return pollOrderDelivered(api, orderId);
}

module.exports = { getPlatform, canPurchase, formatPriceYuan, purchase };
