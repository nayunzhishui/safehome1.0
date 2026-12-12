// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const {
  VERSION,
  BOUNDARY,
  hasLocalNotice,
  latest,
  agreed,
  finishServiceConsent,
} = require("../../../utils/serviceConsent");
const { getAuthUser, requireLogin } = require("../../../utils/authGuard");

const SUPERVISION_NOTICE = {
  title: "人工支持知情说明",
  purpose: "human_support_request",
  text: "输入内容可能以草稿保存在本机，仅当前账号可恢复。你主动发给项目支持老师的说明及关联记录，将用于人工补充理解并按授权由支持老师查阅。这里不是实时危机服务，请不要填写不必要的身份信息。",
};

async function ensureSupervisionConsent(page, api) {
  if (!hasLocalNotice()) {
    throw new Error("请先返回首页阅读隐私与基础使用说明，再使用人工支持。");
  }
  if (page._consentPending) {
    throw new Error("请先完成当前知情确认。");
  }
  const userId = (getAuthUser() || {}).id;
  if (!userId) {
    throw new Error("请先登录，再确认本人的知情选择。");
  }
  const ensureSameUser = () => {
    if (page._consentDisposed) throw new Error("页面已关闭，请重新进入后确认。");
    if (typeof getCurrentPages === "function") {
      const pages = getCurrentPages();
      if (pages.length && pages[pages.length - 1] !== page) {
        throw new Error("页面已切换，请回到原页面重新确认。");
      }
    }
    if ((getAuthUser() || {}).id !== userId) {
      throw new Error("账号已变化，请重新打开页面确认。");
    }
  };
  page._consentPending = true;
  try {
    await new Promise((resolve, reject) => {
      if (!wx.getPrivacySetting) {
        reject(new Error("当前微信版本无法确认隐私状态，请更新微信后返回首页重试。"));
        return;
      }
      wx.getPrivacySetting({
        success: (result) => (result.needAuthorization
          ? (wx.requirePrivacyAuthorize
            ? wx.requirePrivacyAuthorize({
              success: resolve,
              fail: () => reject(new Error("尚未完成微信隐私授权，本次内容未提交。")),
            })
            : reject(new Error("当前微信版本无法完成隐私授权，请更新后重试。")))
          : resolve()),
        fail: () => reject(new Error("微信隐私状态暂时无法确认，请稍后重试。")),
      });
    });
    ensureSameUser();
    const payload = await api.listConsentRecords();
    ensureSameUser();
    const items = payload.items || [];
    const current = latest(items, "service_data");
    const withdrawal = Math.max(
      0,
      ...items
        .filter((item) => item.consent_type === "service_data" && !agreed(item))
        .map((item) => Number(item.event_version || 0)),
    );
    const matching = items.find(
      (item) => item.consent_type === "service_data"
        && agreed(item)
        && item.consent_version === VERSION
        && item.purpose === SUPERVISION_NOTICE.purpose
        && Number(item.event_version || 0) > withdrawal,
    );
    if (agreed(current) && matching) return true;
    const accepted = await new Promise((resolve) => {
      page._resolveServiceConsent = resolve;
      wx.showModal({
        title: SUPERVISION_NOTICE.title,
        content: `${SUPERVISION_NOTICE.text}\n\n${BOUNDARY}`,
        confirmText: "同意继续",
        cancelText: "暂不同意",
        success: (result) => resolve(result.confirm === true),
        fail: () => resolve(false),
      });
    });
    ensureSameUser();
    if (!accepted) return false;
    await api.createConsent({
      consent_type: "service_data",
      agreed: true,
      consent_version: VERSION,
      purpose: SUPERVISION_NOTICE.purpose,
      reason: SUPERVISION_NOTICE.title,
      expected_latest_id: current ? current.id : undefined,
    });
    ensureSameUser();
    return true;
  } finally {
    page._consentPending = false;
    page._resolveServiceConsent = null;
  }
}

async function beginSupervisionEntry(page, api, options, route) {
  page._entryOptions = options || {};
  const query = Object.entries(options || {})
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  if (!requireLogin({
    redirectUrl: route + (query ? `?${query}` : ""),
    message: "请先登录，再确认本人的知情选择。",
  })) {
    return false;
  }
  try {
    if (!(await ensureSupervisionConsent(page, api))) {
      if (!page._consentDisposed) {
        page.setData({ errorMessage: "尚未同意本功能的数据处理说明，本页草稿尚未恢复或保存。" });
      }
      return false;
    }
    if (page._consentDisposed) return false;
    page.setData({ serviceReady: true, errorMessage: "" });
    await page.loadAfterConsent(options || {});
    return true;
  } catch (error) {
    if (!page._consentDisposed) {
      page.setData({ errorMessage: error.message || "知情说明暂时无法确认，请稍后重试。" });
    }
    return false;
  }
}

module.exports = {
  beginSupervisionEntry,
  finishServiceConsent,
};
