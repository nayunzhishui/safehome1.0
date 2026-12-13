const { getAnonymousUserId } = require("./userIdentity");
const { DEFAULT_CLOUD_CONFIG, getCloudConfig } = require("./cloudConfig");
const { captureAuthSession, isCurrentAuthSession } = require("../utils/authGuard");

const DEFAULT_CONTAINER_SERVICE = DEFAULT_CLOUD_CONFIG.containerService;
const DEFAULT_CLOUD_ENV_ID = DEFAULT_CLOUD_CONFIG.cloudEnvId;
const DEFAULT_HTTP_BASE_URL = DEFAULT_CLOUD_CONFIG.httpBaseUrl;
const PENDING_LOGOUT_KEY = "safehome_pending_logout";
const PENDING_LOGOUT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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

function removeStorageSafe(key) {
  try {
    if (typeof wx !== "undefined" && typeof wx.removeStorageSync === "function") {
      wx.removeStorageSync(key);
    }
  } catch (error) {
    // 忽略本机存储清理异常
  }
}

function getClientVersion() {
  try {
    const account = wx.getAccountInfoSync && wx.getAccountInfoSync();
    const miniProgram = account && account.miniProgram;
    return miniProgram && (miniProgram.version || miniProgram.envVersion) || "dev-unversioned";
  } catch (error) {
    return "dev-unversioned";
  }
}

function getResponseHeader(headers, name) {
  const target = String(name).toLowerCase();
  const source = headers || {};
  const key = Object.keys(source).find((item) => String(item).toLowerCase() === target);
  return key ? String(source[key] || "") : "";
}

function transportMetadata(headers = {}, requestId = "") {
  return {
    requestId: requestId || getResponseHeader(headers, "X-Request-ID"),
    clientVersion: getClientVersion(),
    serviceVersion: getResponseHeader(headers, "X-SafeHome-Service-Version"),
    buildId: getResponseHeader(headers, "X-SafeHome-Build-ID"),
    occurredAt: new Date().toISOString(),
  };
}

const ERROR_MESSAGES_BY_STATUS = {
  400: "提交内容还不完整，请检查后再试一次。",
  401: "登录状态已过期，请重新登录后再继续。",
  403: "当前账号没有权限执行这个操作。",
  404: "没有找到对应内容，可能已经更新或不可访问。",
  409: "当前内容已被更新，请刷新后再试一次。",
  422: "提交内容还不完整，请检查后再试一次。",
  429: "操作有点频繁，请稍后再试。",
  500: "服务暂时没有响应，请稍后再试。",
  502: "服务暂时没有响应，请稍后再试。",
  503: "服务暂时没有响应，请稍后再试。",
  504: "服务暂时没有响应，请稍后再试。",
};

const ERROR_MESSAGES_BY_CODE = {
  validation_error: "提交内容还不完整，请检查后再试一次。",
  auth_required: "登录状态已过期，请重新登录后再继续。",
  rate_limit_unavailable: "请求保护暂时不可用，请稍后再试。",
  unauthorized: "登录状态已过期，请重新登录后再继续。",
  invalid_credentials: "用户名或密码不正确，请重新输入。",
  account_locked: "该账号因多次登录失败已暂时锁定，请稍后再试。",
  account_inactive: "该账号当前不可用，请联系管理员核对账号状态。",
  temporary_credential_expired: "该账号的临时密码已过期，请联系管理员重置密码。",
  forbidden: "当前账号没有权限执行这个操作。",
  not_found: "没有找到对应内容，可能已经更新或不可访问。",
  network_error: "现在没能连上，请检查网络后再试一次。",
  local_http_error: "本地后端连接失败，请确认 Flask 已启动后再试一次。",
  wechat_login_config_missing: "微信登录暂不可用，请尝试手机号快捷登录或账号密码登录。",
  wechat_login_failed: "微信登录凭证已失效，请重新尝试。",
  wechat_phone_config_missing: "手机号快捷登录尚未开通，请使用微信一键登录或账号密码登录。",
  wechat_phone_config_invalid: "手机号快捷登录暂不可用，请使用其他登录方式。",
  wechat_phone_exchange_failed: "手机号验证未完成，请稍后重新授权或使用其他登录方式。",
  wechat_phone_permission_denied: "手机号登录暂不可用，请使用微信或账号登录。",
  wechat_phone_invalid: "微信没有返回有效手机号，请重新授权。",
  wechat_service_unavailable: "微信服务暂时没有响应，请稍后重试。",
  wechat_network_unavailable: "服务器暂时无法连接微信服务，请稍后重试或使用账号密码登录。",
  wechat_upstream_http_error: "微信服务拒绝了服务器连接，请稍后重试或使用账号密码登录。",
  wechat_upstream_invalid_response: "微信服务返回异常，请稍后重试或使用账号密码登录。",
  phone_account_conflict: "该手机号已关联其他账号，请使用原账号登录。",
  backend_role_quick_login_forbidden: "研究者、支持人员和管理员请使用后台账号登录。",
  last_login_identity: "请先连接另一种登录方式，再撤销当前唯一登录方式。",
  identity_version_conflict: "账号状态已更新，请刷新后重试。",
  merge_version_conflict: "账号合并流程已更新，请重新读取后操作。",
  password_change_required: "首次登录需要先设置新密码。",
  not_eligible: "最近 30 天记录还不够 3 条，继续记录后即可生成。",
  safety_cooldown_active: "当前仍在安全冷静期内，请先照顾好当下的安全，冷静期后再恢复常规页面。",
  version_conflict: "内容已在其他地方更新，请刷新后再试一次。",
  entitlement_required: "需要先解锁对应权益后再查看。",
  sku_not_available: "该方案暂未开放购买。",
  platform_not_supported: "当前设备暂不支持购买。",
  commerce_not_available: "支付功能暂未开放。",
  order_not_payable: "当前订单状态无法重复支付。",
  student_entry_disabled: "当前版本仅面向家长开放注册。",
};

const API_ENDPOINTS = {
  healthz: "/healthz",
  readyz: "/readyz",
  goals: "/api/goals",
  diaries: "/api/diaries",
  emotionThermometer: "/api/emotion-thermometer",
  emotionThermometerDay: "/api/emotion-thermometer/day",
  emotionThermometerTrend: "/api/emotion-thermometer/trend",
  feedbackGenerate: "/api/feedback/generate",
  cards: "/api/cards",
  cardsQuick: "/api/cards/quick",
  cardsRecommend: "/api/cards/recommend",
  trainingPlan: "/api/training-plan",
  journeyToday: "/api/journey/today",
  feedbackLedger: "/api/feedback-ledger",
  feedbackLedgerSummary: "/api/feedback-ledger/summary",
  trainingRecommendationReplay: "/api/training-plan/recommendations/replay",
  trainingPlanAssignment: "/api/training-plan/assignment",
  notificationConfig: "/api/notifications/config",
  notificationConsent: "/api/notifications/consent",
  programs: "/api/programs",
  programDetailBase: "/api/programs/:id",
  programEntriesBase: "/api/programs/:id/entries",
  assessments: "/api/assessments",
  assessmentResults: "/api/assessment-results",
  assessmentResultsHistory: "/api/assessment-results/history",
  assessmentProfilePositionBase: "/api/assessment-results/:id/profile-position",
  assessmentExploratoryAnalysisBase: "/api/assessment-results/:id/exploratory-analysis",
  consent: "/api/consent",
  profile: "/api/profile",
  profileStats: "/api/profile/stats",
  progressSummary: "/api/progress-summary",
  messages: "/api/messages",
  authRegister: "/api/auth/register",
  authLogin: "/api/auth/login",
  authChangePassword: "/api/auth/change-password",
  authCapabilities: "/api/auth/capabilities",
  authWechatLogin: "/api/auth/wechat-login",
  authPhoneLogin: "/api/auth/phone-login",
  authLogout: "/api/auth/logout",
  authMe: "/api/auth/me",
  authIdentityStatus: "/api/auth/identity-status",
  authIdentityUnbind: "/api/auth/identity-unbind",
  authDataClaimPreview: "/api/auth/data-claim-preview",
  authDataClaim: "/api/auth/data-claim",
  checkins: "/api/checkins",
  weeklyReport: "/api/weekly-report",
  growthOverview: "/api/growth/overview",
  productEvents: "/api/product-events",
  privacyRequests: "/api/privacy/requests",
  privacyDeleteMyData: "/api/privacy/delete-my-data",
  thermometerAnchors: "/api/thermometer-anchors",
  thermometerAnchorsMe: "/api/thermometer-anchors/me",
  insightsBaseline: "/api/insights/baseline",
  insightsPeerSceneCounts: "/api/insights/peer-scene-counts",
  deepReportPreview: "/api/deep-report/preview",
  deepReport: "/api/deep-report",
  deepReportLatest: "/api/deep-report/latest",
  commerceSkus: "/api/commerce/skus",
  commerceOrders: "/api/commerce/orders",
  commerceOrderBase: "/api/commerce/orders/:id",
  commerceEntitlementsMe: "/api/commerce/entitlements/me",
  commerceMockPay: "/api/commerce/mock/pay",
  contentMapNextStep: "/api/content-map/next-step",
  contentMapLibrary: "/api/content-map/library",
  contentMapPhrases: "/api/content-map/phrases",
  contentMapPosters: "/api/content-map/posters",
  contentMapScaleExplainers: "/api/content-map/scale-explainers",
  contentMapWritingFeedback: "/api/content-map/writing-feedback",
  homeBootstrap: "/api/home/bootstrap",
  triageClusters: "/api/content-map/triage-clusters",
  perfectionismState: "/api/perfectionism/state",
  peerResonance: "/api/insights/peer-resonance",
  safetyState: "/api/safety/state",
  safetyConfirmCard: "/api/safety/confirm-card",
  safetyResumeNormal: "/api/safety/resume-normal",
  privacySelfDeleteRequest: "/api/privacy/self-delete/request",
  privacySelfDeleteCancel: "/api/privacy/self-delete/cancel",
  privacySelfDeleteStatus: "/api/privacy/self-delete/status",
};

function createSafeHomeApi(options = {}) {
  const cloudConfig = getCloudConfig(options);
  const containerService = cloudConfig.containerService;
  const cloudEnvId = cloudConfig.cloudEnvId;
  const httpBaseUrl = cloudConfig.httpBaseUrl;
  const localHttpBaseUrl = cloudConfig.localHttpBaseUrl;
  const useLocalHttp = cloudConfig.useLocalHttp;
  const defaultUserId = options.defaultUserId || getAnonymousUserId();
  const defaultHeaders = options.defaultHeaders || {};

  function getCurrentDefaultUserId() {
    try {
      const storedUser = readStorageSafe("auth_user", null);
      if (storedUser && storedUser.id) {
        return storedUser.id;
      }
      if (typeof storedUser === "string" && storedUser) {
        const parsed = JSON.parse(storedUser);
        if (parsed && parsed.id) {
          return parsed.id;
        }
      }
    } catch (error) {
      // Ignore malformed local auth state and keep anonymous trial mode working.
    }
    return defaultUserId;
  }

  function withDefaultUser(data = {}) {
    return {
      ...data,
      user_id: data.user_id || getCurrentDefaultUserId(),
    };
  }

  function clearAuthSession() {
    removeStorageSafe("auth_token");
    removeStorageSafe("auth_user");
    removeStorageSafe("safehome_dismissed_data_claim_id");
    removeStorageSafe("safehome:selectedTrainingCard");
    removeStorageSafe("safehome:latestTrainingRecommendation");
    removeStorageSafe("safehome:threeDayLightPlan");
    removeStorageSafe("safehome.quickCard.pending");
    removeStorageSafe("safehome.quickCard.pendingEvents");
    removeStorageSafe("safehome.channel");
    try {
      const app = typeof getApp === "function" ? getApp() : null;
      if (app && app.globalData) {
        app.globalData.token = "";
        app.globalData.user = null;
      }
    } catch (error) {
      // getApp can be unavailable in isolated service-layer tests.
    }
  }

  function getPendingLogout() {
    const pending = readStorageSafe(PENDING_LOGOUT_KEY, null);
    if (!pending || typeof pending !== "object" || !pending.user_id || !pending.requested_at) {
      removeStorageSafe(PENDING_LOGOUT_KEY);
      return null;
    }
    const requestedAt = Date.parse(pending.requested_at);
    if (!Number.isFinite(requestedAt) || Date.now() - requestedAt > PENDING_LOGOUT_MAX_AGE_MS) {
      removeStorageSafe(PENDING_LOGOUT_KEY);
      return null;
    }
    return pending;
  }

  function markPendingLogout(user) {
    if (!user || !user.id) return null;
    const marker = {
      user_id: String(user.id),
      auth_epoch: Number.isInteger(user.auth_epoch) ? user.auth_epoch : null,
      requested_at: new Date().toISOString(),
    };
    writeStorageSafe(PENDING_LOGOUT_KEY, marker);
    return marker;
  }

  function clearPendingLogout() {
    removeStorageSafe(PENDING_LOGOUT_KEY);
  }

  function clearPendingLogoutForUser(userId) {
    const pending = getPendingLogout();
    if (!pending || pending.user_id === String(userId || "")) {
      clearPendingLogout();
    }
  }

  function withPendingLogout(data = {}) {
    const pending = getPendingLogout();
    if (!pending) return data;
    return {
      ...data,
      revoke_previous_sessions: true,
      pending_logout_user_id: pending.user_id,
      pending_logout_auth_epoch: pending.auth_epoch,
    };
  }

  function saveAuthResult(result) {
    if (result && result.token) {
      writeStorageSafe("auth_token", result.token);
      writeStorageSafe("auth_user", result.user || null);
      removeStorageSafe("safehome_anonymous_user_id");
    }
    if (result && result.pending_logout_resolved) {
      clearPendingLogout();
    }
    return result;
  }

  function request(path, options = {}) {
    const method = options.method || "GET";
    const debug = {
      env: cloudEnvId,
      service: containerService,
      transport: useLocalHttp ? "local-http" : "cloud-container",
      path,
      method,
      clientVersion: getClientVersion(),
    };
    const authToken = options.authToken !== undefined
      ? options.authToken
      : readStorageSafe("auth_token", "") || "";
    const authHeader = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    // wx.request 和云托管调用都不接受 PATCH：改用 POST 发，后端按这个头当 PATCH 处理。
    const wireMethod = method === "PATCH" ? "POST" : method;
    const extraHeader = {
      ...(method === "PATCH" ? { "X-HTTP-Method-Override": "PATCH" } : {}),
      ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    };

    return new Promise((resolve, reject) => {
      if (options.requiresAuth && !authToken) {
        reject({
          code: "auth_required",
          message: ERROR_MESSAGES_BY_CODE.auth_required,
          retryable: false,
          path,
          method,
          status: 401,
          statusCode: 401,
          debug,
          debugMessage: "本接口需要先登录，小程序端未找到 auth_token。",
          ...transportMetadata(),
        });
        return;
      }

      if (useLocalHttp) {
        wx.request({
          url: `${localHttpBaseUrl}${path}`,
          method: wireMethod,
          data: options.data || {},
          dataType: options.rawText ? "text" : "json",
          timeout: options.timeout || 15000,
          header: {
            "content-type": "application/json",
            ...authHeader,
            ...defaultHeaders,
            ...extraHeader,
            ...(options.header || {}),
          },
          success(res) {
            if (options.rawText) settleText(res, resolve, reject, path, method, debug, authToken);
            else handleResponse(res, resolve, reject, path, method, debug, authToken);
          },
          fail(err) {
            reject({
              code: err.errCode || "local_http_error",
              message: ERROR_MESSAGES_BY_CODE.local_http_error,
              retryable: true,
              debugMessage: `本地 HTTP 调试请求失败：${localHttpBaseUrl}${path}`,
              path,
              method,
              status: 0,
              detail: err,
              debug,
              ...transportMetadata(),
            });
          },
        });
        return;
      }

      if (!wx.cloud || !wx.cloud.callContainer) {
        const debugMessage = `云托管调用不可用，请确认微信开发者工具已启用云开发环境。当前 env=${cloudEnvId}，service=${containerService}，path=${path}。`;
        console.warn("[safehome api]", debugMessage);
        reject({
          code: "cloud_container_unavailable",
          message: "网络好像没连上，请检查网络后再试一次。",
          retryable: true,
          debugMessage,
          debug,
          ...transportMetadata(),
        });
        return;
      }

      wx.cloud.callContainer({
        config: {
          env: cloudEnvId,
        },
        path,
        method: wireMethod,
        data: options.data || {},
        dataType: options.rawText ? "text" : "json",
        header: {
          "content-type": "application/json",
          ...authHeader,
          ...defaultHeaders,
          ...extraHeader,
          ...(options.header || {}),
          "X-WX-SERVICE": containerService,
        },
        success(res) {
          if (options.rawText) settleText(res, resolve, reject, path, method, debug, authToken);
          else handleResponse(res, resolve, reject, path, method, debug, authToken);
        },
        fail(err) {
          const debugMessage = `云托管调用失败，请检查云环境 ID、云托管服务名和服务状态。当前 env=${cloudEnvId}，service=${containerService}，path=${path}。`;
          console.warn("[safehome api]", debugMessage, err);
          reject({
            code: err.errCode || "network_error",
            message: "现在没能连上，请检查网络后再试一次。",
            retryable: true,
            debugMessage,
            path,
            method,
            status: 0,
            detail: err,
            debug,
            ...transportMetadata(),
          });
        },
      });
    });
  }

  // 导出这类 CSV 接口成功时直接返回文本；出错时仍是 JSON 错误信封。
  function settleText(res, resolve, reject, path, method, debug, authToken) {
    const statusCode = res.statusCode || 0;
    if (statusCode >= 200 && statusCode < 300 && typeof res.data === "string") {
      if (authToken !== (readStorageSafe("auth_token", "") || "")) {
        reject({ code: "auth_session_changed", message: "登录状态已变化，请重新打开页面。", status: 409, retryable: false, path, method });
        return;
      }
      resolve(res.data);
      return;
    }
    let payload = res.data;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch (error) {
        payload = null;
      }
    }
    handleResponse({ ...res, data: payload }, resolve, reject, path, method, debug, authToken);
  }

  function handleResponse(res, resolve, reject, path, method, debug, authToken) {
    if (authToken !== (readStorageSafe("auth_token", "") || "")) {
      reject({ code: "auth_session_changed", message: "登录状态已变化，请重新打开页面。", status: 409, retryable: false, path, method });
      return;
    }
    const statusCode = res.statusCode || 0;
    const payload = res.data;

    if (statusCode < 200 || statusCode >= 300) {
      const backendCode = String(payload && payload.error && payload.error.code || "");
      if (statusCode === 401 && backendCode !== "invalid_credentials"
          && authToken && authToken === (readStorageSafe("auth_token", "") || "")) {
        clearAuthSession();
      }
      reject(normalizeApiError({
        path,
        method,
        statusCode,
        payload,
        headers: res.header || res.headers || {},
        debug,
      }));
      return;
    }

    if (payload && payload.ok === false) {
      reject(normalizeApiError({
        path,
        method,
        statusCode,
        payload,
        headers: res.header || res.headers || {},
        debug,
      }));
      return;
    }

    resolve(payload && payload.data !== undefined ? payload.data : payload);
  }

  function normalizeApiError({ path, method, statusCode, payload, headers, debug }) {
    const backendError = payload && payload.error ? payload.error : {};
    const rawCode = backendError.code || payload && payload.code || "api_error";
    const code = String(rawCode || "api_error");
    const rawMessage = backendError.message || payload && payload.message || "";
    const retryable = statusCode === 0 || statusCode === 429 || statusCode >= 500;
    const message = getSafeUserMessage(code, statusCode);

    return {
      code,
      message,
      retryable,
      path,
      method,
      status: statusCode,
      statusCode,
      payload,
      debug,
      debugMessage: rawMessage ? `后端返回：${rawMessage}` : "",
      ...transportMetadata(headers, String(payload && payload.request_id || "")),
    };
  }

  function getSafeUserMessage(code, statusCode) {
    if (ERROR_MESSAGES_BY_CODE[code]) {
      return ERROR_MESSAGES_BY_CODE[code];
    }
    if (ERROR_MESSAGES_BY_STATUS[statusCode]) {
      return ERROR_MESSAGES_BY_STATUS[statusCode];
    }
    if (statusCode >= 500) {
      return ERROR_MESSAGES_BY_STATUS[500];
    }
    return "请求暂时没有完成，请稍后再试。";
  }

  function pickDeepWindow(params) {
    const raw = params && typeof params === "object" ? params.window_days : params;
    if (typeof raw === "boolean" || raw === null || raw === undefined || raw === "") return null;
    const n = Number(raw);
    return n === 7 || n === 30 || n === 90 ? n : null;
  }

  function queryString(params = {}) {
    const query = Object.keys(params)
      .filter((key) => params[key] !== undefined && params[key] !== "")
      .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
      .join("&");
    return query ? `?${query}` : "";
  }

  function endpointWithId(template, id) {
    return template.replace(":id", encodeURIComponent(id));
  }

  const client = {
    request,
    getDebugConfig() {
      return {
        cloudEnvId,
        containerService,
        httpBaseUrl,
        localHttpBaseUrl,
        useLocalHttp,
        transport: useLocalHttp ? "local-http" : "cloud-container",
        defaultUserId,
      };
    },

    healthz() {
      return request(API_ENDPOINTS.healthz);
    },

    readyz() {
      return request(API_ENDPOINTS.readyz);
    },

    login(data) {
      return request(API_ENDPOINTS.authLogin, {
        method: "POST",
        data: withPendingLogout({
          ...data,
          anonymous_id: defaultUserId,
        }),
      }).then(saveAuthResult);
    },

    getAuthCapabilities() {
      return request(API_ENDPOINTS.authCapabilities);
    },

    getDataClaimPreview() {
      return request(API_ENDPOINTS.authDataClaimPreview, { requiresAuth: true });
    },

    getIdentityStatus() {
      return request(API_ENDPOINTS.authIdentityStatus, { requiresAuth: true });
    },

    unbindIdentity(identityType, expectedAuthEpoch) {
      return request(API_ENDPOINTS.authIdentityUnbind, {
        method: "POST",
        data: {
          identity_type: identityType,
          expected_auth_epoch: expectedAuthEpoch,
          confirm: true,
        },
        requiresAuth: true,
      });
    },

    claimAnonymousData(claimId, expectedVersion = 0) {
      return request(API_ENDPOINTS.authDataClaim, {
        method: "POST",
        data: { claim_id: claimId, confirm: true, expected_version: expectedVersion },
        header: { "Idempotency-Key": `data-claim-${claimId}` },
        requiresAuth: true,
      });
    },

    changePassword(data) {
      return request(API_ENDPOINTS.authChangePassword, {
        method: "POST",
        data,
        requiresAuth: true,
      }).then((result) => {
        if (result && result.token) {
          writeStorageSafe("auth_token", result.token);
          writeStorageSafe("auth_user", result.user || null);
        }
        return result;
      });
    },

    updateMyNickname(nickname) {
      return request(API_ENDPOINTS.authMe, {
        method: "POST",
        data: { nickname },
        requiresAuth: true,
      }).then((result) => {
        if (result && result.user) writeStorageSafe("auth_user", result.user);
        return result;
      });
    },

    wechatLogin(data) {
      return request(API_ENDPOINTS.authWechatLogin, {
        method: "POST",
        data: withPendingLogout({
          ...data,
          anonymous_id: defaultUserId,
        }),
      }).then(saveAuthResult);
    },

    phoneLogin(data) {
      return request(API_ENDPOINTS.authPhoneLogin, {
        method: "POST",
        data: withPendingLogout({
          ...data,
          anonymous_id: defaultUserId,
        }),
      }).then(saveAuthResult);
    },

    register(data) {
      return request(API_ENDPOINTS.authRegister, {
        method: "POST",
        data: {
          ...data,
          anonymous_id: defaultUserId,
        },
      }).then((result) => {
        if (result && result.token) {
          writeStorageSafe("auth_token", result.token);
          writeStorageSafe("auth_user", result.user || null);
          removeStorageSafe("safehome_anonymous_user_id");
        }
        return result;
      });
    },

    logout() {
      const authToken = readStorageSafe("auth_token", "") || "";
      const authUser = readStorageSafe("auth_user", null) || null;
      return request(API_ENDPOINTS.authLogout, {
        method: "POST",
        authToken,
      }).then((result) => {
        clearPendingLogoutForUser(authUser && authUser.id);
        const currentToken = readStorageSafe("auth_token", "") || "";
        if (currentToken && authToken !== currentToken) {
          return { tokens_revoked: false, pending_logout: false, session_changed: true };
        }
        clearAuthSession();
        return { ...result, pending_logout: false };
      }).catch((error) => {
        const currentToken = readStorageSafe("auth_token", "") || "";
        if (currentToken && authToken !== currentToken) {
          return { tokens_revoked: false, pending_logout: false, session_changed: true };
        }
        const pending = authToken ? markPendingLogout(authUser) : null;
        clearAuthSession();
        return {
          tokens_revoked: false,
          pending_logout: Boolean(pending),
          error_code: error && error.code || "logout_request_failed",
        };
      });
    },

    createGoal(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.goals, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    createConsent(data) {
      const { user_id: _ignoredUserId, subject_id: _ignoredSubjectId, ...selfConsent } = data || {};
      return request(API_ENDPOINTS.consent, {
        method: "POST",
        data: selfConsent,
        requiresAuth: true,
      });
    },

    listConsentRecords() {
      return request(API_ENDPOINTS.consent, { requiresAuth: true });
    },

    createDiary(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.diaries, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    listDiaries(params = {}) {
      return request(`${API_ENDPOINTS.diaries}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    updateDiary(id, data = {}) {
      return request(`${API_ENDPOINTS.diaries}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        data,
        requiresAuth: true,
      });
    },

    deleteDiary(id) {
      return request(`${API_ENDPOINTS.diaries}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        requiresAuth: true,
      });
    },

    createEmotionThermometer(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.emotionThermometer, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getEmotionThermometerDay(params = {}) {
      return request(`${API_ENDPOINTS.emotionThermometerDay}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getEmotionThermometerTrend(params = {}) {
      return request(`${API_ENDPOINTS.emotionThermometerTrend}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    deleteEmotionThermometer(id) {
      return request(`${API_ENDPOINTS.emotionThermometer}/${encodeURIComponent(id)}`, { method: "DELETE", requiresAuth: true });
    },

    generateFeedback(data) {
      return request(API_ENDPOINTS.feedbackGenerate, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    createProfile(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.profile, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getProfileStats(params = {}) {
      return request(`${API_ENDPOINTS.profileStats}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getProgressSummary(params = {}) {
      return request(`${API_ENDPOINTS.progressSummary}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    listMessages(params = {}) {
      return request(`${API_ENDPOINTS.messages}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getMessage(id, params = {}) {
      return request(`${API_ENDPOINTS.messages}/${encodeURIComponent(id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    markAllMessagesRead(params = {}) {
      return request(`${API_ENDPOINTS.messages}/read-all`, {
        method: "POST",
        data: withDefaultUser(params),
        requiresAuth: true,
      });
    },

    listCards() {
      return request(API_ENDPOINTS.cards);
    },

    // 单张训练卡详情；生产环境未过临床审校的卡返回 404，调用方需自行兜底。
    getCardDetail(cardId) {
      return request(`${API_ENDPOINTS.cards}/${encodeURIComponent(String(cardId || ""))}`);
    },

    recommendCards(params = {}) {
      return request(
        `${API_ENDPOINTS.cardsRecommend}${queryString({
          ...params,
          tags: Array.isArray(params.tags) ? params.tags.join(",") : params.tags,
        })}`,
      );
    },

    getTrainingPlan(params = {}) {
      return request(`${API_ENDPOINTS.trainingPlan}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getTodayJourney(params = {}) {
      return request(`${API_ENDPOINTS.journeyToday}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    createFeedbackLedgerEntry(data) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      return request(API_ENDPOINTS.feedbackLedger, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    applyFeedbackLedgerAction(entryId, data = {}) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      return request(`${API_ENDPOINTS.feedbackLedger}/${encodeURIComponent(entryId)}/actions`, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    replayTrainingRecommendation(data = {}) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      return request(API_ENDPOINTS.trainingRecommendationReplay, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getFeedbackLedgerSummary(params = {}) {
      return request(`${API_ENDPOINTS.feedbackLedgerSummary}${queryString(params)}`, { requiresAuth: true });
    },

    listPrivacyRequests(params = {}) {
      return request(`${API_ENDPOINTS.privacyRequests}${queryString(params)}`, { requiresAuth: true });
    },

    createPrivacyDeleteRequest(data = {}) {
      return request(API_ENDPOINTS.privacyDeleteMyData, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    cancelPrivacyRequest(requestId, data = {}, idempotencyKey = "") {
      return request(`${API_ENDPOINTS.privacyRequests}/${encodeURIComponent(requestId)}/cancel`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    appealPrivacyRequest(requestId, data = {}, idempotencyKey = "") {
      return request(`${API_ENDPOINTS.privacyRequests}/${encodeURIComponent(requestId)}/appeal`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    saveTrainingPlanAssignment(data) {
      return request(API_ENDPOINTS.trainingPlanAssignment, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    getNotificationConfig(params = {}) {
      return request(`${API_ENDPOINTS.notificationConfig}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    saveNotificationConsent(data) {
      return request(API_ENDPOINTS.notificationConsent, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    listPrograms(params = {}) {
      return request(`${API_ENDPOINTS.programs}${queryString(params)}`, { requiresAuth: Boolean(params.include_drafts) });
    },

    getProgram(id, params = {}) {
      return request(`${endpointWithId(API_ENDPOINTS.programDetailBase, id)}${queryString(params)}`, { requiresAuth: Boolean(params.include_drafts) });
    },

    listProgramEntries(programId, params = {}) {
      return request(`${endpointWithId(API_ENDPOINTS.programEntriesBase, programId)}${queryString(withDefaultUser(params))}`, {
        requiresAuth: true,
      });
    },

    createProgramEntry(programId, data) {
      return request(endpointWithId(API_ENDPOINTS.programEntriesBase, programId), {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    listAssessments(params = {}) {
      return request(`${API_ENDPOINTS.assessments}${queryString(params)}`);
    },

    getAssessment(id) {
      return request(`${API_ENDPOINTS.assessments}/${encodeURIComponent(id)}`);
    },

    createAssessmentResult(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.assessmentResults, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    listAssessmentResults(params = {}) {
      return request(`${API_ENDPOINTS.assessmentResults}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getAssessmentResult(id, params = {}) {
      return request(`${API_ENDPOINTS.assessmentResults}/${encodeURIComponent(id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getAssessmentResultsHistory(worksheetId, params = {}) {
      return request(`${API_ENDPOINTS.assessmentResultsHistory}${queryString(withDefaultUser({ ...params, worksheet_id: worksheetId }))}`, { requiresAuth: true });
    },

    getAssessmentProfilePosition(id, params = {}) {
      return request(`${endpointWithId(API_ENDPOINTS.assessmentProfilePositionBase, id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getAssessmentExploratoryAnalysis(id, params = {}) {
      return request(`${endpointWithId(API_ENDPOINTS.assessmentExploratoryAnalysisBase, id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    trackProductEvent(eventName, metadata = {}, clientEventId = "") {
      return request(API_ENDPOINTS.productEvents, {
        method: "POST",
        data: { event_name: eventName, metadata, client_event_id: clientEventId || undefined },
        requiresAuth: true,
      });
    },

    createCheckin(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.checkins, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    listCheckins(params = {}) {
      return request(`${API_ENDPOINTS.checkins}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getWeeklyReport(params = {}) {
      return request(`${API_ENDPOINTS.weeklyReport}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getGrowthOverview(params = {}) {
      return request(`${API_ENDPOINTS.growthOverview}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getQuickCards() {
      return request(API_ENDPOINTS.cardsQuick);
    },

    getThermometerAnchors() {
      return request(API_ENDPOINTS.thermometerAnchors);
    },

    saveMyThermometerAnchors(anchors) {
      return request(API_ENDPOINTS.thermometerAnchorsMe, {
        method: "PUT",
        data: { anchors },
        requiresAuth: true,
      });
    },

    getPersonalBaseline() {
      return request(API_ENDPOINTS.insightsBaseline, { requiresAuth: true });
    },

    getPeerSceneCounts(week = "") {
      return request(`${API_ENDPOINTS.insightsPeerSceneCounts}${queryString({ week })}`, {
        requiresAuth: true,
      });
    },

    getDeepReportPreview(params = {}) {
      const days = pickDeepWindow(params);
      return request(`${API_ENDPOINTS.deepReportPreview}${days ? queryString({ window_days: days }) : ""}`, { requiresAuth: true });
    },

    generateDeepReport(params = {}) {
      const days = pickDeepWindow(params);
      return request(API_ENDPOINTS.deepReport, {
        method: "POST",
        data: days ? { window_days: days } : {},
        requiresAuth: true,
      });
    },

    getLatestDeepReport(params = {}) {
      const days = pickDeepWindow(params);
      return request(`${API_ENDPOINTS.deepReportLatest}${days ? queryString({ window_days: days }) : ""}`, { requiresAuth: true });
    },

    getCommerceSkus() {
      return request(API_ENDPOINTS.commerceSkus, { requiresAuth: true });
    },

    createCommerceOrder(data) {
      return request(API_ENDPOINTS.commerceOrders, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    getCommerceOrder(orderId) {
      return request(endpointWithId(API_ENDPOINTS.commerceOrderBase, orderId), {
        requiresAuth: true,
      });
    },

    getMyEntitlements() {
      return request(API_ENDPOINTS.commerceEntitlementsMe, { requiresAuth: true });
    },

    mockPayCommerceOrder(orderId) {
      return request(API_ENDPOINTS.commerceMockPay, {
        method: "POST",
        data: { order_id: orderId },
        requiresAuth: true,
      });
    },

    getContentMapNextStep(id, riskLevel = "") {
      return request(`${API_ENDPOINTS.contentMapNextStep}${queryString({ id, risk_level: riskLevel })}`);
    },

    getContentLibrary(scene = "") {
      return request(`${API_ENDPOINTS.contentMapLibrary}${queryString(scene ? { scene } : {})}`);
    },

    getPhraseLibrary(scene = "") {
      return request(`${API_ENDPOINTS.contentMapPhrases}${queryString(scene ? { scene } : {})}`);
    },

    getScaleExplainers(worksheetId = "") {
      return request(`${API_ENDPOINTS.contentMapScaleExplainers}${queryString(worksheetId ? { worksheet_id: worksheetId } : {})}`);
    },

    evaluateWritingFeedback(data = {}) {
      return request(API_ENDPOINTS.contentMapWritingFeedback, {
        method: "POST",
        data,
      });
    },

    buildMediaUrl(pathOrUrl) {
      const raw = String(pathOrUrl || "").trim();
      if (!raw) return "";
      if (/^(https?:\/\/|cloud:\/\/)/i.test(raw)) return raw;
      if (!raw.startsWith("/")) return "";
      const base = (useLocalHttp ? localHttpBaseUrl : httpBaseUrl) || "";
      if (!base) return "";
      return `${base.replace(/\/$/, "")}${raw}`;
    },

    buildPosterImageUrl(edition, cardId) {
      const ed = edition === "celadon" ? "celadon" : "watercolor";
      const id = String(cardId || "").trim().toUpperCase();
      if (!/^K-(?:0[1-9]|[1-5]\d|6[0-4])$/.test(id)) return "";
      const base = (useLocalHttp ? localHttpBaseUrl : httpBaseUrl) || "";
      if (!base) return "";
      return `${base.replace(/\/$/, "")}${API_ENDPOINTS.contentMapPosters}/${ed}/${id}.jpg`;
    },

    getHomeBootstrap() {
      return request(API_ENDPOINTS.homeBootstrap);
    },

    getTriageClusters() {
      return request(API_ENDPOINTS.triageClusters);
    },

    getPerfectionismState() {
      return request(API_ENDPOINTS.perfectionismState, { requiresAuth: true });
    },

    savePerfectionismState(state, expectedVersion) {
      const payload =
        expectedVersion === undefined &&
        state &&
        typeof state === "object" &&
        Object.prototype.hasOwnProperty.call(state, "state") &&
        Object.prototype.hasOwnProperty.call(state, "expected_version")
          ? state
          : { state, expected_version: expectedVersion };
      return request(API_ENDPOINTS.perfectionismState, {
        method: "POST",
        data: payload,
        requiresAuth: true,
      });
    },

    postPeerResonance(clusterId) {
      const payload =
        clusterId && typeof clusterId === "object"
          ? { cluster_id: String(clusterId.cluster_id || "") }
          : { cluster_id: String(clusterId || "") };
      return request(API_ENDPOINTS.peerResonance, {
        method: "POST",
        data: payload,
      });
    },

    getSafetyState() {
      return request(API_ENDPOINTS.safetyState, { requiresAuth: true });
    },

    confirmSafetyCard(actionId) {
      const payload =
        actionId && typeof actionId === "object"
          ? { action_id: String(actionId.action_id || "") }
          : { action_id: String(actionId || "") };
      return request(API_ENDPOINTS.safetyConfirmCard, {
        method: "POST",
        data: payload,
        requiresAuth: true,
      });
    },

    resumeSafetyNormal() {
      return request(API_ENDPOINTS.safetyResumeNormal, {
        method: "POST",
        data: {},
        requiresAuth: true,
      });
    },

    requestPrivacySelfDelete(reason = "") {
      const text = reason && typeof reason === "object" ? String(reason.reason || "") : String(reason || "");
      return request(API_ENDPOINTS.privacySelfDeleteRequest, {
        method: "POST",
        data: { confirm_delete: true, reason: text },
        requiresAuth: true,
      });
    },

    cancelPrivacySelfDelete() {
      return request(API_ENDPOINTS.privacySelfDeleteCancel, {
        method: "POST",
        data: {},
        requiresAuth: true,
      });
    },

    getPrivacySelfDeleteStatus() {
      return request(API_ENDPOINTS.privacySelfDeleteStatus, { requiresAuth: true });
    },
  };
  const consentFeatures = {
    createGoal: "goal",
    createDiary: "diary",
    createCheckin: "checkin",
    createEmotionThermometer: "thermometer",
    createProfile: "assessment",
    createAssessmentResult: "assessment",
    createProgramEntry: "program",
  };
  Object.entries(consentFeatures).forEach(([name, feature]) => {
    const submit = client[name];
    if (typeof submit !== "function") return;
    client[name] = async (...args) => {
      const session = captureAuthSession();
      const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
      const page = pages[pages.length - 1];
      if (!page) throw { code: "consent_required", message: "请在对应功能页面阅读知情说明后再提交。" };
      const { ensureServiceConsent } = require("../utils/serviceConsent");
      if (!await ensureServiceConsent(page, client, feature)) {
        throw { code: "consent_declined", message: "尚未同意本功能的数据处理说明，本次内容未提交。" };
      }
      if (!isCurrentAuthSession(session)) {
        throw { code: "auth_session_changed", message: "登录状态已变化，请重新打开页面。" };
      }
      return submit(...args);
    };
  });
  return client;
}

module.exports = {
  API_ENDPOINTS,
  DEFAULT_CLOUD_ENV_ID,
  DEFAULT_CONTAINER_SERVICE,
  DEFAULT_HTTP_BASE_URL,
  createSafeHomeApi,
};
