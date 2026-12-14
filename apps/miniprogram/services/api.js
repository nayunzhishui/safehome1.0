const { getAnonymousUserId } = require("./userIdentity");
const { DEFAULT_CLOUD_CONFIG, getCloudConfig } = require("./cloudConfig");
const { captureAuthSession, isCurrentAuthSession } = require("../utils/authGuard");
const resetSafetyStateMemory = () => { try { const s = require("../utils/safetyState"); if (s && typeof s.resetInMemory === "function") s.resetInMemory(); } catch (e) {} };
const DEFAULT_CONTAINER_SERVICE = DEFAULT_CLOUD_CONFIG.containerService;
const DEFAULT_CLOUD_ENV_ID = DEFAULT_CLOUD_CONFIG.cloudEnvId;
const DEFAULT_HTTP_BASE_URL = DEFAULT_CLOUD_CONFIG.httpBaseUrl;
const PENDING_LOGOUT_KEY = "safehome_pending_logout", PENDING_LOGOUT_MAX_AGE_MS = 6048e5;
const hasWx = (m) => typeof wx !== "undefined" && typeof wx[m] === "function";
const readStorageSafe = (k, fb = "") => { try { if (hasWx("getStorageSync")) { const v = wx.getStorageSync(k); return v === undefined || v === null ? fb : v; } } catch (e) {} return fb; };
const writeStorageSafe = (k, v) => { try { if (hasWx("setStorageSync")) wx.setStorageSync(k, v); } catch (e) {} };
const removeStorageSafe = (k) => { try { if (hasWx("removeStorageSync")) wx.removeStorageSync(k); } catch (e) {} };
const getClientVersion = () => { try { const a = wx.getAccountInfoSync && wx.getAccountInfoSync(), m = a && a.miniProgram; return m && (m.version || m.envVersion) || "dev-unversioned"; } catch (e) { return "dev-unversioned"; } };
const getResponseHeader = (h, n) => { const t = String(n).toLowerCase(), s = h || {}, k = Object.keys(s).find((i) => String(i).toLowerCase() === t); return k ? String(s[k] || "") : ""; };
const transportMetadata = (h = {}, rid = "") => ({
 requestId: rid || getResponseHeader(h, "X-Request-ID"), clientVersion: getClientVersion(),
 serviceVersion: getResponseHeader(h, "X-SafeHome-Service-Version"), buildId: getResponseHeader(h, "X-SafeHome-Build-ID"), occurredAt: new Date().toISOString(),
});
const M_VAL = "提交内容还不完整，请检查后再试一次。", M_AUTH = "登录状态已过期，请重新登录后再继续。", M_FORB = "当前账号没有权限执行这个操作。",
 M_404 = "没有找到对应内容，可能已经更新或不可访问。", M_413 = "提交的内容超出大小限制，请精简后再试。", M_UPG = "当前小程序版本需要更新，请更新后再继续。",
 M_500 = "服务暂时没有响应，请稍后再试。", M_WX = "请稍后重试或使用账号密码登录。", M_SC = "登录状态已变化，请重新打开页面。";
const ERROR_MESSAGES_BY_STATUS = {
 400: M_VAL, 401: M_AUTH, 403: M_FORB, 404: M_404, 409: "当前内容已被更新，请刷新后再试一次。",
 413: M_413, 422: M_VAL, 426: M_UPG, 429: "操作有点频繁，请稍后再试。", 500: M_500, 502: M_500, 503: M_500, 504: M_500,
};
const ERROR_MESSAGES_BY_CODE = {
 validation_error: M_VAL, auth_required: M_AUTH, rate_limit_unavailable: "请求保护暂时不可用，请稍后再试。", unauthorized: M_AUTH,
 invalid_credentials: "用户名或密码不正确，请重新输入。", account_locked: "该账号因多次登录失败已暂时锁定，请稍后再试。",
 account_inactive: "该账号当前不可用，请联系管理员核对账号状态。", temporary_credential_expired: "该账号的临时密码已过期，请联系管理员重置密码。",
 forbidden: M_FORB, not_found: M_404, network_error: "现在没能连上，请检查网络后再试一次。",
 local_http_error: "本地后端连接失败，请确认 Flask 已启动后再试一次。",
 wechat_login_config_missing: "微信登录暂不可用，请尝试手机号快捷登录或账号密码登录。",
 wechat_login_failed: "微信登录凭证已失效，请重新尝试。",
 wechat_phone_config_missing: "手机号快捷登录尚未开通，请使用微信一键登录或账号密码登录。",
 wechat_phone_config_invalid: "手机号快捷登录暂不可用，请使用其他登录方式。",
 wechat_phone_exchange_failed: "手机号验证未完成，请稍后重新授权或使用其他登录方式。",
 wechat_phone_permission_denied: "手机号登录暂不可用，请使用微信或账号登录。",
 wechat_phone_invalid: "微信没有返回有效手机号，请重新授权。",
 wechat_service_unavailable: "微信服务暂时没有响应，请稍后重试。",
 wechat_network_unavailable: "服务器暂时无法连接微信服务，" + M_WX,
 wechat_upstream_http_error: "微信服务拒绝了服务器连接，" + M_WX,
 wechat_upstream_invalid_response: "微信服务返回异常，" + M_WX,
 phone_account_conflict: "该手机号已关联其他账号，请使用原账号登录。",
 backend_role_quick_login_forbidden: "研究者、支持人员和管理员请使用后台账号登录。",
 last_login_identity: "请先连接另一种登录方式，再撤销当前唯一登录方式。",
 identity_version_conflict: "账号状态已更新，请刷新后重试。",
 merge_version_conflict: "账号合并流程已更新，请重新读取后操作。",
 password_change_required: "首次登录需要先设置新密码。",
 not_eligible: "最近 30 天记录还不够 3 条，继续记录后即可生成。",
 safety_cooldown_active: "当前仍在安全冷静期内，请先照顾好当下的安全，冷静期后再恢复常规页面。",
 version_conflict: "内容已在其他地方更新，请刷新后再试一次。",
 idempotency_conflict: "这条同步请求状态已变化，请刷新后再试。",
 state_budget_exceeded: "云端记录已达 64 KB 上限，新内容已暂存本机，可先清理不需要的旧条后再同步。",
 state_busy: "工坊正在同步，请稍后再试。",
 entitlement_required: "需要先解锁对应权益后再查看。",
 sku_not_available: "该方案暂未开放购买。", platform_not_supported: "当前设备暂不支持购买。",
 commerce_not_available: "支付功能暂未开放。", order_not_payable: "当前订单状态无法重复支付。",
 student_entry_disabled: "当前版本仅面向家长开放注册。", payload_too_large: M_413, upgrade_required: M_UPG,
 card_not_available: "这张练习卡暂不可用或已调整，请返回选择其他练习卡。",
};
const SESSION_TEMP_KEYS = [
 "safehome_dismissed_data_claim_id", "safehome:selectedTrainingCard", "safehome:taskDetailCheckinHandoff",
 "safehome:latestTrainingRecommendation", "safehome:threeDayLightPlan", "safehome.quickCard.pending",
 "safehome.quickCard.pendingEvents", "safehome.channel", "safehome_safety_state",
 "safehome_saved_pattern_snapshots", "safehome_peer_resonance", "safehome_gentle_reminder_once",
];
const USER_TEMP_PFX = ["safehome_saved_pattern_snapshots:", "safehome_peer_resonance:user:", "safehome_gentle_reminder_once:user:"];
function clearSessionTempCaches(userId = "") {
 const keys = SESSION_TEMP_KEYS.slice(), uid = String(userId || ((readStorageSafe("auth_user", null) || {}).id) || "");
 if (uid) USER_TEMP_PFX.forEach((p) => keys.push(p + uid));
 try { if (hasWx("getStorageInfoSync")) ((wx.getStorageInfoSync() || {}).keys || []).forEach((k) => { if (USER_TEMP_PFX.some((p) => k.startsWith(p))) keys.push(k); }); } catch (e) {}
 keys.forEach(removeStorageSafe); resetSafetyStateMemory();
}
function clearAuthSession(userId = "") {
 let uid = userId;
 try { const app = typeof getApp === "function" ? getApp() : null; if (app && app.globalData) { if (!uid && app.globalData.user && app.globalData.user.id) uid = String(app.globalData.user.id); app.globalData.token = ""; app.globalData.user = null; } } catch (e) {}
 clearSessionTempCaches(uid); removeStorageSafe("auth_token"); removeStorageSafe("auth_user");
}
const A = "/api/", AA = A + "auth/", CM = A + "content-map/", CO = A + "commerce/", PR = A + "privacy/", ET = A + "emotion-thermometer", AR = A + "assessment-results", FL = A + "feedback-ledger", DR = A + "deep-report", TP = A + "training-plan", SF = A + "safety/", PG = A + "programs";
const API_ENDPOINTS = {
 healthz: "/healthz", readyz: "/readyz", goals: A + "goals", diaries: A + "diaries",
 emotionThermometer: ET, emotionThermometerDay: ET + "/day", emotionThermometerTrend: ET + "/trend",
 feedbackGenerate: A + "feedback/generate", cards: A + "cards", cardsQuick: A + "cards/quick", cardsRecommend: A + "cards/recommend",
 trainingPlan: TP, journeyToday: A + "journey/today", feedbackLedger: FL, feedbackLedgerSummary: FL + "/summary",
 trainingRecommendationReplay: TP + "/recommendations/replay", trainingPlanAssignment: TP + "/assignment",
 notificationConfig: A + "notifications/config", notificationConsent: A + "notifications/consent",
 programs: PG, programDetailBase: PG + "/:id", programEntriesBase: PG + "/:id/entries",
 assessments: A + "assessments", assessmentResults: AR, assessmentResultsHistory: AR + "/history",
 assessmentProfilePositionBase: AR + "/:id/profile-position", assessmentExploratoryAnalysisBase: AR + "/:id/exploratory-analysis",
 consent: A + "consent", profile: A + "profile", profileStats: A + "profile/stats",
 progressSummary: A + "progress-summary", inkScroll: A + "progress-summary/ink-scroll", messages: A + "messages",
 authRegister: AA + "register", authLogin: AA + "login", authChangePassword: AA + "change-password",
 authCapabilities: AA + "capabilities", authWechatLogin: AA + "wechat-login", authPhoneLogin: AA + "phone-login",
 authLogout: AA + "logout", authMe: AA + "me", authIdentityStatus: AA + "identity-status",
 authIdentityUnbind: AA + "identity-unbind", authDataClaimPreview: AA + "data-claim-preview", authDataClaim: AA + "data-claim",
 checkins: A + "checkins", weeklyReport: A + "weekly-report", growthOverview: A + "growth/overview",
 productEvents: A + "product-events", privacyRequests: PR + "requests", privacyDeleteMyData: PR + "delete-my-data",
 thermometerAnchors: A + "thermometer-anchors", thermometerAnchorsMe: A + "thermometer-anchors/me",
 insightsBaseline: A + "insights/baseline", insightsPeerSceneCounts: A + "insights/peer-scene-counts",
 deepReportPreview: DR + "/preview", deepReport: DR, deepReportLatest: DR + "/latest",
 commerceSkus: CO + "skus", commerceOrders: CO + "orders", commerceOrderBase: CO + "orders/:id",
 commerceEntitlementsMe: CO + "entitlements/me", commerceMockPay: CO + "mock/pay",
 contentMapNextStep: CM + "next-step", contentMapLibrary: CM + "library", contentMapPhrases: CM + "phrases",
 contentMapPosters: CM + "posters", contentMapScaleExplainers: CM + "scale-explainers", contentMapWritingFeedback: CM + "writing-feedback",
 homeBootstrap: A + "home/bootstrap", nextLightStep: A + "home/next-light-step", triageClusters: CM + "triage-clusters",
 perfectionismState: A + "perfectionism/state", perfectionismStateMerge: A + "perfectionism/state/merge",
 peerResonance: A + "insights/peer-resonance", safetyState: SF + "state", safetyConfirmCard: SF + "confirm-card", safetyResumeNormal: SF + "resume-normal",
 privacySelfDeleteRequest: PR + "self-delete/request", privacySelfDeleteCancel: PR + "self-delete/cancel", privacySelfDeleteStatus: PR + "self-delete/status",
};
function createSafeHomeApi(options = {}) {
 const { containerService, cloudEnvId, httpBaseUrl, localHttpBaseUrl, useLocalHttp } = getCloudConfig(options);
 const defaultUserId = options.defaultUserId || getAnonymousUserId(), defaultHeaders = options.defaultHeaders || {};
 const getUid = () => { try { const s = readStorageSafe("auth_user", null), u = typeof s === "string" && s ? JSON.parse(s) : s; if (u && u.id) return u.id; } catch (e) {} return defaultUserId; };
 const withDefaultUser = (d = {}) => ({ ...d, user_id: d.user_id || getUid() });
 function getPendingLogout() {
  const p = readStorageSafe(PENDING_LOGOUT_KEY, null), t = p && Date.parse(p.requested_at);
  if (!p || typeof p !== "object" || !p.user_id || !Number.isFinite(t) || Date.now() - t > PENDING_LOGOUT_MAX_AGE_MS) { removeStorageSafe(PENDING_LOGOUT_KEY); return null; }
  return p;
 }
 const markPendingLogout = (u) => { if (!u || !u.id) return null; const m = { user_id: String(u.id), auth_epoch: Number.isInteger(u.auth_epoch) ? u.auth_epoch : null, requested_at: new Date().toISOString() }; writeStorageSafe(PENDING_LOGOUT_KEY, m); return m; };
 const clearPendingLogout = () => removeStorageSafe(PENDING_LOGOUT_KEY);
 const withPendingLogout = (d = {}) => { const p = getPendingLogout(); return p ? { ...d, revoke_previous_sessions: true, pending_logout_user_id: p.user_id, pending_logout_auth_epoch: p.auth_epoch } : d; };
 function saveAuthResult(r) {
  if (r && r.token) {
   const prev = readStorageSafe("auth_user", null);
   if (String((prev && prev.id) || "") !== String((r.user && r.user.id) || "")) clearSessionTempCaches();
   writeStorageSafe("auth_token", r.token); writeStorageSafe("auth_user", r.user || null);
   removeStorageSafe("safehome_anonymous_user_id"); resetSafetyStateMemory();
   try { const app = typeof getApp === "function" ? getApp() : null; if (app && app.globalData) { app.globalData.token = r.token; app.globalData.user = r.user || null; } } catch (e) {}
  }
  if (r && r.pending_logout_resolved) clearPendingLogout();
  return r;
 }
 function request(path, opts = {}) {
  const method = opts.method || "GET", debug = { env: cloudEnvId, service: containerService, transport: useLocalHttp ? "local-http" : "cloud-container", path, method, clientVersion: getClientVersion() };
  const authToken = opts.authToken !== undefined ? opts.authToken : (readStorageSafe("auth_token", "") || "");
  const header = { "content-type": "application/json", ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}), ...defaultHeaders, ...(method === "PATCH" ? { "X-HTTP-Method-Override": "PATCH" } : {}), ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}), ...(opts.header || {}) };
  return new Promise((resolve, reject) => {
   if (opts.requiresAuth && !authToken) return reject({ code: "auth_required", message: M_AUTH, retryable: false, path, method, status: 401, statusCode: 401, debug, debugMessage: "本接口需要先登录，小程序端未找到 auth_token。", ...transportMetadata() });
   const common = { method: method === "PATCH" ? "POST" : method, data: opts.data || {}, dataType: opts.rawText ? "text" : "json", timeout: opts.timeout || 15000, success: (res) => (opts.rawText ? settleText : handleResponse)(res, resolve, reject, path, method, debug, authToken) };
   if (useLocalHttp) {
    return wx.request({ ...common, url: `${localHttpBaseUrl}${path}`, header, fail: (err) => reject({ code: err.errCode || "local_http_error", message: ERROR_MESSAGES_BY_CODE.local_http_error, retryable: true, debugMessage: `本地 HTTP 调试请求失败：${localHttpBaseUrl}${path}`, path, method, status: 0, detail: err, debug, ...transportMetadata() }) });
   }
   if (!wx.cloud || !wx.cloud.callContainer) {
    const debugMessage = `云托管调用不可用，请确认微信开发者工具已启用云开发环境。当前 env=${cloudEnvId}，service=${containerService}，path=${path}。`;
    console.warn("[safehome api]", debugMessage);
    return reject({ code: "cloud_container_unavailable", message: "网络好像没连上，请检查网络后再试一次。", retryable: true, debugMessage, debug, ...transportMetadata() });
   }
   wx.cloud.callContainer({
    ...common, config: { env: cloudEnvId }, path, header: { ...header, "X-WX-SERVICE": containerService },
    fail(err) {
     const debugMessage = `云托管调用失败，请检查云环境 ID、云托管服务名和服务状态。当前 env=${cloudEnvId}，service=${containerService}，path=${path}。`;
     console.warn("[safehome api]", debugMessage, err);
     reject({ code: err.errCode || "network_error", message: ERROR_MESSAGES_BY_CODE.network_error, retryable: true, debugMessage, path, method, status: 0, detail: err, debug, ...transportMetadata() });
    },
   });
  });
 }
 function settleText(res, resolve, reject, path, method, debug, authToken) {
  const sc = res.statusCode || 0;
  if (sc >= 200 && sc < 300 && typeof res.data === "string") {
   if (authToken !== (readStorageSafe("auth_token", "") || "")) return reject({ code: "auth_session_changed", message: M_SC, status: 409, retryable: false, path, method });
   return resolve(res.data);
  }
  let p = res.data;
  if (typeof p === "string") { try { p = JSON.parse(p); } catch (e) { p = null; } }
  handleResponse({ ...res, data: p }, resolve, reject, path, method, debug, authToken);
 }
 function handleResponse(res, resolve, reject, path, method, debug, authToken) {
  if (authToken !== (readStorageSafe("auth_token", "") || "")) return reject({ code: "auth_session_changed", message: M_SC, status: 409, retryable: false, path, method });
  const statusCode = res.statusCode || 0, payload = res.data, headers = res.header || res.headers || {};
  if (statusCode < 200 || statusCode >= 300 || (payload && payload.ok === false)) {
   const bc = String(payload && payload.error && payload.error.code || "");
   if (statusCode === 401 && bc !== "invalid_credentials" && authToken && authToken === (readStorageSafe("auth_token", "") || "")) clearAuthSession();
   return reject(normalizeApiError({ path, method, statusCode, payload, headers, debug }));
  }
  resolve(payload && payload.data !== undefined ? payload.data : payload);
 }
 function normalizeApiError({ path, method, statusCode, payload, headers, debug }) {
  const be = payload && payload.error ? payload.error : {}, code = String(be.code || (payload && payload.code) || "api_error"), rawMsg = be.message || (payload && payload.message) || "";
  return {
   code, message: ERROR_MESSAGES_BY_CODE[code] || ERROR_MESSAGES_BY_STATUS[statusCode] || (statusCode >= 500 ? M_500 : "请求暂时没有完成，请稍后再试。"),
   retryable: statusCode === 0 || statusCode === 429 || statusCode >= 500,
   path, method, status: statusCode, statusCode, details: be.details || null, payload, debug,
   debugMessage: rawMsg ? `后端返回：${rawMsg}` : "", ...transportMetadata(headers, String(payload && payload.request_id || "")),
  };
 }
 const pickDeepWindow = (p) => { const r = p && typeof p === "object" ? p.window_days : p, n = typeof r === "boolean" || r === null || r === undefined || r === "" ? 0 : Number(r); return n === 7 || n === 30 || n === 90 ? n : null; };
 const queryString = (p = {}) => { const q = Object.keys(p).filter((k) => p[k] !== undefined && p[k] !== "").map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(p[k])}`).join("&"); return q ? `?${q}` : ""; };
 const epId = (t, id) => t.replace(":id", encodeURIComponent(id));
 const E = API_ENDPOINTS, auth = { requiresAuth: true }, enc = encodeURIComponent;
 const getU = (ep, p = {}) => request(`${ep}${queryString(withDefaultUser(p))}`, auth);
 const postU = (ep, d = {}) => request(ep, { method: "POST", data: withDefaultUser(d), requiresAuth: true });
 const postA = (ep, data = {}, key = "") => request(ep, { method: "POST", data, header: key ? { "Idempotency-Key": key } : {}, requiresAuth: true });
 const postSub = (ep, d) => postA(ep, withDefaultUser(d), d.client_submission_id || "");
 const postKey = (ep, d = {}) => postA(ep, { ...d }, (d && d.idempotency_key) || "");
 const getAnonId = () => options.defaultUserId || getAnonymousUserId();
 const authLoginReq = (ep, d) => { const aid = getAnonId(); return request(ep, { method: "POST", data: withPendingLogout({ ...d, anonymous_id: aid, anon_id: aid }) }).then(saveAuthResult); };
 const client = {
  request,
  getDebugConfig: () => ({ cloudEnvId, containerService, httpBaseUrl, localHttpBaseUrl, useLocalHttp, transport: useLocalHttp ? "local-http" : "cloud-container", defaultUserId }),
  unbindIdentity: (identity_type, expected_auth_epoch) => postA(E.authIdentityUnbind, { identity_type, expected_auth_epoch, confirm: true }),
  claimAnonymousData: (claim_id, expected_version = 0) => postA(E.authDataClaim, { claim_id, confirm: true, expected_version }, `data-claim-${claim_id}`),
  changePassword: (d) => postA(E.authChangePassword, d).then((r) => { if (r && r.token) { writeStorageSafe("auth_token", r.token); writeStorageSafe("auth_user", r.user || null); } return r; }),
  updateMyNickname: (nickname) => postA(E.authMe, { nickname }).then((r) => { if (r && r.user) writeStorageSafe("auth_user", r.user); return r; }),
  register: (d) => { const aid = getAnonId(); return request(E.authRegister, { method: "POST", data: { ...d, anonymous_id: aid, anon_id: aid } }).then(saveAuthResult); },
  logout() {
   const tok = readStorageSafe("auth_token", "") || "", usr = readStorageSafe("auth_user", null) || null;
   return request(E.authLogout, { method: "POST", authToken: tok }).then((res) => {
    const p = getPendingLogout(); if (!p || p.user_id === String((usr && usr.id) || "")) clearPendingLogout();
    const cur = readStorageSafe("auth_token", "") || "";
    if (cur && tok !== cur) return { tokens_revoked: false, pending_logout: false, session_changed: true };
    clearAuthSession(); return { ...res, pending_logout: false };
   }).catch((err) => {
    const cur = readStorageSafe("auth_token", "") || "";
    if (cur && tok !== cur) return { tokens_revoked: false, pending_logout: false, session_changed: true };
    const pending = tok ? markPendingLogout(usr) : null;
    clearAuthSession(); return { tokens_revoked: false, pending_logout: Boolean(pending), error_code: err && err.code || "logout_request_failed" };
   });
  },
  createConsent: (d) => { const { user_id: _u, subject_id: _s, ...self } = d || {}; return postA(E.consent, self); },
  updateDiary: (id, data = {}) => request(`${E.diaries}/${enc(id)}`, { method: "PATCH", data, requiresAuth: true }),
  deleteDiary: (id) => request(`${E.diaries}/${enc(id)}`, { method: "DELETE", requiresAuth: true }),
  deleteEmotionThermometer: (id) => request(`${E.emotionThermometer}/${enc(id)}`, { method: "DELETE", requiresAuth: true }),
  getInkScroll(p = {}) {
   const q = {}, d = pickDeepWindow(p), rt = p && typeof p === "object" ? p.current_tension : undefined;
   if (d) q.window_days = d;
   if (typeof rt === "number" && Number.isFinite(rt)) q.current_tension = Math.max(0, Math.min(10, Math.round(rt)));
   return request(`${E.inkScroll}${queryString(q)}`, auth);
  },
  getNextLightStep(p = {}) {
   const q = {}, o = p && typeof p === "object" ? p : {}, st = String(o.child_stage || "").trim().toLowerCase(), rt = o.current_tension;
   if (st === "all" || st === "preschool" || st === "primary" || st === "teen") q.child_stage = st;
   if (typeof rt === "number" && Number.isFinite(rt)) q.current_tension = Math.max(0, Math.min(10, Math.round(rt)));
   return request(`${E.nextLightStep}${queryString(q)}`, auth);
  },
  getMessage: (id, p = {}) => getU(`${E.messages}/${enc(id)}`, p),
  getCardDetail: (id) => request(`${E.cards}/${enc(String(id || ""))}`),
  recommendCards: (p = {}) => request(`${E.cardsRecommend}${queryString({ ...p, tags: Array.isArray(p.tags) ? p.tags.join(",") : p.tags })}`),
  applyFeedbackLedgerAction: (id, d = {}) => postKey(`${E.feedbackLedger}/${enc(id)}/actions`, d),
  getFeedbackLedgerSummary: (p = {}) => request(`${E.feedbackLedgerSummary}${queryString(p)}`, auth),
  listPrivacyRequests: (p = {}) => request(`${E.privacyRequests}${queryString(p)}`, auth),
  cancelPrivacyRequest: (id, d = {}, k = "") => postA(`${E.privacyRequests}/${enc(id)}/cancel`, d, k),
  appealPrivacyRequest: (id, d = {}, k = "") => postA(`${E.privacyRequests}/${enc(id)}/appeal`, d, k),
  listPrograms: (p = {}) => request(`${E.programs}${queryString(p)}`, { requiresAuth: Boolean(p.include_drafts) }),
  getProgram: (id, p = {}) => request(`${epId(E.programDetailBase, id)}${queryString(p)}`, { requiresAuth: Boolean(p.include_drafts) }),
  listProgramEntries: (id, p = {}) => getU(epId(E.programEntriesBase, id), p),
  createProgramEntry: (id, d) => postU(epId(E.programEntriesBase, id), d),
  listAssessments: (p = {}) => request(`${E.assessments}${queryString(p)}`),
  getAssessment: (id) => request(`${E.assessments}/${enc(id)}`),
  getAssessmentResult: (id, p = {}) => getU(`${E.assessmentResults}/${enc(id)}`, p),
  getAssessmentResultsHistory: (worksheet_id, p = {}) => getU(E.assessmentResultsHistory, { ...p, worksheet_id }),
  getAssessmentProfilePosition: (id, p = {}) => getU(epId(E.assessmentProfilePositionBase, id), p),
  getAssessmentExploratoryAnalysis: (id, p = {}) => getU(epId(E.assessmentExploratoryAnalysisBase, id), p),
  trackProductEvent(event_name, metadata = {}, client_event_id = "") {
   const data = { event_name, metadata, anon_id: getAnonId(), client_event_id: client_event_id || undefined, ...(metadata && metadata.channel ? { channel: metadata.channel } : {}) };
   return request(E.productEvents, { method: "POST", data, requiresAuth: false });
  },
  mergeAnonEvents: (anonId) => postA(`${E.productEvents}/merge-anon`, { anon_id: anonId || getAnonId() }),
  saveMyThermometerAnchors: (anchors) => request(E.thermometerAnchorsMe, { method: "PUT", data: { anchors }, requiresAuth: true }),
  getPeerSceneCounts: (week = "") => request(`${E.insightsPeerSceneCounts}${queryString({ week })}`, auth),
  getDeepReportPreview: (p = {}) => { const d = pickDeepWindow(p); return request(`${E.deepReportPreview}${d ? queryString({ window_days: d }) : ""}`, auth); },
  generateDeepReport: (p = {}) => { const d = pickDeepWindow(p); return postA(E.deepReport, d ? { window_days: d } : {}); },
  getLatestDeepReport: (p = {}) => { const d = pickDeepWindow(p); return request(`${E.deepReportLatest}${d ? queryString({ window_days: d }) : ""}`, auth); },
  getCommerceOrder: (id) => request(epId(E.commerceOrderBase, id), auth),
  mockPayCommerceOrder: (order_id) => postA(E.commerceMockPay, { order_id }),
  getContentMapNextStep: (id, risk_level = "") => request(`${E.contentMapNextStep}${queryString({ id, risk_level })}`),
  getContentLibrary: (scene = "") => request(`${E.contentMapLibrary}${queryString(scene ? { scene } : {})}`),
  getPhraseLibrary: (scene = "") => request(`${E.contentMapPhrases}${queryString(scene ? { scene } : {})}`),
  getScaleExplainers: (worksheet_id = "") => request(`${E.contentMapScaleExplainers}${queryString(worksheet_id ? { worksheet_id } : {})}`),
  evaluateWritingFeedback: (data = {}) => request(E.contentMapWritingFeedback, { method: "POST", data }),
  buildMediaUrl(pathOrUrl) {
   const raw = String(pathOrUrl || "").trim();
   if (!raw) return "";
   if (/^(https?:\/\/|cloud:\/\/)/i.test(raw)) return raw;
   if (!raw.startsWith("/")) return "";
   const base = (useLocalHttp ? localHttpBaseUrl : httpBaseUrl) || "";
   return base ? `${base.replace(/\/$/, "")}${raw}` : "";
  },
  buildPosterImageUrl(edition, cardId) {
   const ed = edition === "celadon" ? "celadon" : "watercolor", id = String(cardId || "").trim().toUpperCase(), base = (useLocalHttp ? localHttpBaseUrl : httpBaseUrl) || "";
   return /^K-(?:0[1-9]|[1-5]\d|6[0-4])$/.test(id) && base ? `${base.replace(/\/$/, "")}${E.contentMapPosters}/${ed}/${id}.jpg` : "";
  },
  savePerfectionismState(state, expectedVersion) {
   const p = expectedVersion === undefined && state && typeof state === "object" && "state" in state && "expected_version" in state ? state : { state, expected_version: expectedVersion };
   return postA(E.perfectionismState, p);
  },
  mergePerfectionismState(payload = {}, idempotencyKey = "") {
   const p = payload && typeof payload === "object" ? payload : {};
   const key = String(idempotencyKey || p.client_mutation_id || `mp-pf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`).trim(), data = {};
   if (typeof p.expected_version === "number" && Number.isFinite(p.expected_version)) data.expected_version = Math.max(0, Math.floor(p.expected_version));
   if (p.patch && typeof p.patch === "object" && Object.keys(p.patch).length) data.patch = p.patch;
   if (p.mastery_deltas && typeof p.mastery_deltas === "object" && Object.keys(p.mastery_deltas).length) data.mastery_deltas = p.mastery_deltas;
   return request(E.perfectionismStateMerge, { method: "PATCH", data, idempotencyKey: key, requiresAuth: true });
  },
  postPeerResonance: (c) => request(E.peerResonance, { method: "POST", data: { cluster_id: String((c && typeof c === "object" ? c.cluster_id : c) || "") } }),
  confirmSafetyCard: (a) => postA(E.safetyConfirmCard, { action_id: String((a && typeof a === "object" ? a.action_id : a) || "") }),
  resumeSafetyNormal: () => postA(E.safetyResumeNormal, {}),
  requestPrivacySelfDelete: (r = "") => postA(E.privacySelfDeleteRequest, { confirm_delete: true, reason: String((r && typeof r === "object" ? r.reason : r) || "") }),
  cancelPrivacySelfDelete: () => postA(E.privacySelfDeleteCancel, {}),
 };
 const bind = (fn, m) => Object.entries(m).forEach(([k, ep]) => { client[k] = (a) => fn(ep, a); });
 bind((ep) => request(ep), { healthz: E.healthz, readyz: E.readyz, getAuthCapabilities: E.authCapabilities, listCards: E.cards, getQuickCards: E.cardsQuick, getThermometerAnchors: E.thermometerAnchors, getHomeBootstrap: E.homeBootstrap, getTriageClusters: E.triageClusters });
 bind((ep) => request(ep, auth), { getDataClaimPreview: E.authDataClaimPreview, getIdentityStatus: E.authIdentityStatus, listConsentRecords: E.consent, getPersonalBaseline: E.insightsBaseline, getCommerceSkus: E.commerceSkus, getMyEntitlements: E.commerceEntitlementsMe, getPerfectionismState: E.perfectionismState, getSafetyState: E.safetyState, getPrivacySelfDeleteStatus: E.privacySelfDeleteStatus });
 bind(getU, { listDiaries: E.diaries, getEmotionThermometerDay: E.emotionThermometerDay, getEmotionThermometerTrend: E.emotionThermometerTrend, getProfileStats: E.profileStats, getProgressSummary: E.progressSummary, listMessages: E.messages, getTrainingPlan: E.trainingPlan, getTodayJourney: E.journeyToday, getNotificationConfig: E.notificationConfig, listAssessmentResults: E.assessmentResults, listCheckins: E.checkins, getWeeklyReport: E.weeklyReport, getGrowthOverview: E.growthOverview });
 bind(postU, { generateFeedback: E.feedbackGenerate, markAllMessagesRead: `${E.messages}/read-all`, saveTrainingPlanAssignment: E.trainingPlanAssignment, saveNotificationConsent: E.notificationConsent });
 bind(postSub, { createGoal: E.goals, createDiary: E.diaries, createEmotionThermometer: E.emotionThermometer, createProfile: E.profile, createAssessmentResult: E.assessmentResults, createCheckin: E.checkins });
 bind(postKey, { createFeedbackLedgerEntry: E.feedbackLedger, replayTrainingRecommendation: E.trainingRecommendationReplay });
 bind(postA, { createPrivacyDeleteRequest: E.privacyDeleteMyData, createCommerceOrder: E.commerceOrders });
 bind(authLoginReq, { login: E.authLogin, wechatLogin: E.authWechatLogin, phoneLogin: E.authPhoneLogin });
 Object.entries({ createGoal: "goal", createDiary: "diary", createCheckin: "checkin", createEmotionThermometer: "thermometer", createProfile: "assessment", createAssessmentResult: "assessment", createProgramEntry: "program" }).forEach(([name, feature]) => {
  const submit = client[name];
  if (typeof submit !== "function") return;
  client[name] = async (...args) => {
   const session = captureAuthSession(), pages = typeof getCurrentPages === "function" ? getCurrentPages() : [], page = pages[pages.length - 1];
   if (!page) throw { code: "consent_required", message: "请在对应功能页面阅读知情说明后再提交。" };
   const { ensureServiceConsent } = require("../utils/serviceConsent");
   if (!await ensureServiceConsent(page, client, feature)) throw { code: "consent_declined", message: "尚未同意本功能的数据处理说明，本次内容未提交。" };
   if (!isCurrentAuthSession(session)) throw { code: "auth_session_changed", message: M_SC };
   return submit(...args);
  };
 });
 return client;
}
module.exports = { API_ENDPOINTS, DEFAULT_CLOUD_ENV_ID, DEFAULT_CONTAINER_SERVICE, DEFAULT_HTTP_BASE_URL, clearAuthSession, clearSessionTempCaches, createSafeHomeApi };
