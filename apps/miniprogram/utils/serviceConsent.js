const VERSION = "2026.10-service-notice-v4";
const LOCAL_NOTICE_KEY = "safehome_privacy_notice_seen";
const LOCAL_NOTICE_VERSION = "2026.10-privacy-notice-v1";
const PURPOSES = {
  diary: { title: "情绪记录使用说明", purpose: "diary_record", text: "你填写的事件、感受、身体感觉和回应将与登录账号关联，用于保存记录、生成支持性反馈与练习建议。草稿可能保存在本机。请勿填写他人的真实姓名、学校班级、详细住址或联系方式。" },
  assessment: { title: "支持性测评知情说明", purpose: "supportive_assessment", text: "作答和结果将与登录账号关联，用于生成及回看本次支持性测评结果。结果仅提供阶段性观察线索，不作诊断、标签或排名。草稿可能保存在本机。具体适用范围请阅读当前测评说明。" },
  goal: { title: "目标记录知情说明", purpose: "practice_goal", text: "输入内容可能以草稿保存在本机，仅当前账号可恢复。你的练习目标、场景与动机将保存到账号，用于练习追踪与回看；不要填写他人身份信息。" },
  checkin: { title: "练习打卡知情说明", purpose: "practice_checkin", text: "输入内容可能以草稿保存在本机，仅当前账号可恢复。本次练习、完成情况和感受将保存到账号，用于练习追踪和阶段复盘，不用于诊断或排名。" },
  thermometer: { title: "情绪温度计知情说明", purpose: "emotion_thermometer", text: "你的情绪强度、记录时间与补充内容将保存到账号，用于回看自己的变化。这是自我观察记录，不是诊断结果。" },
  relationship: { title: "关系项目参与知情说明", purpose: "relationship_participation", text: "输入内容可能以草稿保存在本机，仅当前账号可恢复。报名与作答将按项目说明保存到账号，用于你选择的关系项目。仍须符合当前项目的年龄、同意与开放条件；本确认不替代监护同意、项目研究同意或其他人的授权。" },
  program: { title: "项目记录知情说明", purpose: "program_entry", text: "输入内容可能以草稿保存在本机，仅当前账号可恢复。你提交的书写、反思和练习感受将保存到当前项目，用于过程复盘、训练建议及必要的人工支持。项目有单独参与条件时，仍需完成原有确认。" },
};
// 每个功能各自确认；共同的边界只留一句，详细说明在“我的→隐私说明”。
const BOUNDARY = "研究等其他用途要另外同意，可以在“我的→隐私说明”里查看和撤回。";
function readStorageSafe(key, fallback = "") {
  try {
    if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") {
      const value = wx.getStorageSync(key);
      return value === undefined || value === null ? fallback : value;
    }
  } catch (error) {
    // 忽略本机存储读取异常
  }
  return fallback;
}
function writeStorageSafe(key, value) {
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
      wx.setStorageSync(key, value);
    }
  } catch (error) {
    // 忽略本机存储写入异常
  }
}
function hasLocalNotice() { return readStorageSafe(LOCAL_NOTICE_KEY, "") === LOCAL_NOTICE_VERSION; }
function acceptLocalNotice() { writeStorageSafe(LOCAL_NOTICE_KEY, LOCAL_NOTICE_VERSION); }
function latest(items, type) {
  return items.filter(item => item.consent_type === type).sort((a, b) => Number(b.event_version || 0) - Number(a.event_version || 0) || String(b.created_at || "").localeCompare(String(a.created_at || "")))[0];
}
function agreed(item) { return !!item && (item.agreed === true || item.agreed === 1); }
async function ensureServiceConsent(page, api, feature, native = true) {
  const notice = PURPOSES[feature];
  if (!hasLocalNotice()) throw new Error("请先返回首页阅读隐私与基础使用说明，再使用本功能。");
  if (!notice) throw new Error("缺少对应功能的知情说明。");
  if (page._consentPending) throw new Error("请先完成当前知情确认。");
  const userId = (readStorageSafe("auth_user", null) || {}).id;
  if (!userId) throw new Error("请先登录，再确认本人的知情选择。");
  const ensureSameUser = () => {
    if (page._consentDisposed) throw new Error("页面已关闭，请重新进入后确认。");
    if (typeof getCurrentPages === "function") {
      const pages = getCurrentPages();
      if (pages.length && pages[pages.length - 1] !== page) throw new Error("页面已切换，请回到原页面重新确认。");
    }
    if ((readStorageSafe("auth_user", null) || {}).id !== userId) throw new Error("账号已变化，请重新打开页面确认。");
  };
  page._consentPending = true;
  try {
    // A local acknowledgement cannot stand in for the current WeChat decision.
    await new Promise((resolve, reject) => {
      if (!wx.getPrivacySetting) { reject(new Error("当前微信版本无法确认隐私状态，请更新微信后返回首页重试。")); return; }
      wx.getPrivacySetting({
        success: result => result.needAuthorization
          ? (wx.requirePrivacyAuthorize
            ? wx.requirePrivacyAuthorize({ success: resolve, fail: () => reject(new Error("尚未完成微信隐私授权，本次内容未提交。")) })
            : reject(new Error("当前微信版本无法完成隐私授权，请更新后重试。")))
          : resolve(),
        fail: () => reject(new Error("微信隐私状态暂时无法确认，请稍后重试。")),
      });
    });
    ensureSameUser();
    const payload = await api.listConsentRecords(); ensureSameUser();
    const items = payload.items || [];
    const current = latest(items, "service_data");
    // A new feature gets a separate explicit event. A newer withdrawal must
    // never be bypassed by an older local acknowledgement or another account.
    const withdrawal = Math.max(0, ...items.filter(item => item.consent_type === "service_data" && !agreed(item)).map(item => Number(item.event_version || 0)));
    const matching = items.find(item => item.consent_type === "service_data" && agreed(item) && item.consent_version === VERSION && item.purpose === notice.purpose && Number(item.event_version || 0) > withdrawal);
    if (agreed(current) && matching) return true;
    const accepted = await new Promise(resolve => {
      page._resolveServiceConsent = resolve;
      if (native) {
        wx.showModal({ title: notice.title, content: notice.text + "\n\n" + BOUNDARY, confirmText: "同意继续", cancelText: "暂不同意", success: result => resolve(result.confirm === true), fail: () => resolve(false) });
      } else {
        page.setData({ serviceConsent: { ...notice, boundary: BOUNDARY } });
      }
    });
    ensureSameUser();
    if (!accepted) return false;
    await api.createConsent({ consent_type: "service_data", agreed: true, consent_version: VERSION, purpose: notice.purpose, reason: notice.title, expected_latest_id: current ? current.id : undefined });
    ensureSameUser();
    return true;
  } finally { page._consentPending = false; page._resolveServiceConsent = null; }
}
function finishServiceConsent(page, accepted) {
  const resolve = page && page._resolveServiceConsent;
  if (page && !page._consentDisposed && typeof page.setData === "function") {
    page.setData({ serviceConsent: null });
  }
  if (resolve) resolve(accepted);
}
async function beginServiceEntry(page, api, feature, options, route) {
  page._entryOptions = options || {};
  const { requireLogin } = require("./authGuard");
  const query = Object.entries(options || {}).map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value)).join("&");
  if (!requireLogin({ redirectUrl: route + (query ? "?" + query : ""), message: "请先登录，再确认本人的知情选择。" })) return;
  try {
    if (!await ensureServiceConsent(page, api, feature)) {
      if (!page._consentDisposed) page.setData({ errorMessage: "尚未同意本功能的数据处理说明；本页草稿尚未恢复或保存。" });
      return;
    }
    if (page._consentDisposed) return;
    page.setData({ serviceReady: true, errorMessage: "" });
    return page.loadAfterConsent(options || {});
  } catch (error) {
    if (!page._consentDisposed) page.setData({ errorMessage: error.message || "知情说明暂时无法确认，请稍后重试。" });
  }
}
module.exports = { VERSION, BOUNDARY, hasLocalNotice, acceptLocalNotice, latest, agreed, ensureServiceConsent, finishServiceConsent, beginServiceEntry };
