const { getAnonymousUserId } = require("./userIdentity");
const { DEFAULT_CLOUD_CONFIG, getCloudConfig } = require("./cloudConfig");

const DEFAULT_CONTAINER_SERVICE = DEFAULT_CLOUD_CONFIG.containerService;
const DEFAULT_CLOUD_ENV_ID = DEFAULT_CLOUD_CONFIG.cloudEnvId;
const DEFAULT_HTTP_BASE_URL = DEFAULT_CLOUD_CONFIG.httpBaseUrl;
const PENDING_LOGOUT_KEY = "safehome_pending_logout";
const PENDING_LOGOUT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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
  wechat_phone_permission_denied: "手机号登录暂不可用，请使用其他登录方式；平台权限需要项目负责人确认。",
  wechat_phone_invalid: "微信没有返回有效手机号，请重新授权。",
  wechat_service_unavailable: "微信服务暂时没有响应，请稍后重试。",
  wechat_network_unavailable: "服务器暂时无法连接微信服务，请稍后重试或使用账号密码登录。",
  wechat_upstream_http_error: "微信服务拒绝了服务器连接，请稍后重试或使用账号密码登录。",
  wechat_upstream_invalid_response: "微信服务返回异常，请稍后重试或使用账号密码登录。",
  phone_account_conflict: "该手机号已关联其他账号，请使用原账号登录。",
  backend_role_quick_login_forbidden: "研究者、督导和管理员请使用后台账号登录。",
  last_login_identity: "请先连接另一种登录方式，再撤销当前唯一登录方式。",
  identity_version_conflict: "账号状态已更新，请刷新后重试。",
  merge_version_conflict: "账号合并流程已更新，请重新读取后操作。",
  account_inactive: "当前账号暂不可用，请改用其他账号或联系项目负责人。",
  password_change_required: "首次登录需要先设置新密码。",
  not_eligible: "最近 30 天记录还不够 8 条，继续记录后即可生成。",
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
  feedbackGenerate: "/api/feedback/generate",
  cards: "/api/cards",
  cardsQuick: "/api/cards/quick",
  cardsRecommend: "/api/cards/recommend",
  trainingPlan: "/api/training-plan",
  journeyToday: "/api/journey/today",
  feedbackLedger: "/api/feedback-ledger",
  feedbackLedgerSummary: "/api/feedback-ledger/summary",
  trainingRecommendationReplay: "/api/training-plan/recommendations/replay",
  trainingRecommendationSnapshots: "/api/training-plan/recommendation-snapshots",
  trainingPlanAssignment: "/api/training-plan/assignment",
  notificationConfig: "/api/notifications/config",
  notificationConsent: "/api/notifications/consent",
  courses: "/api/courses",
  courseDetailBase: "/api/courses/:id",
  courseProgressBase: "/api/courses/:id/progress",
  programs: "/api/programs",
  programDetailBase: "/api/programs/:id",
  programEntriesBase: "/api/programs/:id/entries",
  assessments: "/api/assessments",
  assessmentResults: "/api/assessment-results",
  assessmentProfilePositionBase: "/api/assessment-results/:id/profile-position",
  assessmentExploratoryAnalysisBase: "/api/assessment-results/:id/exploratory-analysis",
  consent: "/api/consent",
  consentAnnotationBase: "/api/consent/:id/annotations",
  profile: "/api/profile",
  profileStats: "/api/profile/stats",
  progressSummary: "/api/progress-summary",
  profileTrend: "/api/profile-trend",
  trainingEffectiveness: "/api/training-effectiveness",
  textAnalysisSummary: "/api/text-analysis/summary",
  showcaseAccess: "/api/showcase-access",
  profileResults: "/api/profile-results",
  messages: "/api/messages",
  riskCheck: "/api/risk/check",
  riskReview: "/api/risk-review",
  modelInfo: "/api/model/info",
  authRegister: "/api/auth/register",
  authLogin: "/api/auth/login",
  authChangePassword: "/api/auth/change-password",
  authCapabilities: "/api/auth/capabilities",
  authWechatLogin: "/api/auth/wechat-login",
  authPhoneLogin: "/api/auth/phone-login",
  authBindPhone: "/api/auth/bind-phone",
  authLogout: "/api/auth/logout",
  authMe: "/api/auth/me",
  authOwnerClaim: "/api/auth/owner-claim",
  authAccounts: "/api/auth/accounts",
  authIdentityStatus: "/api/auth/identity-status",
  authIdentityUnbind: "/api/auth/identity-unbind",
  authAccountMerges: "/api/auth/admin-account-merges",
  authDataClaimPreview: "/api/auth/data-claim-preview",
  authDataClaim: "/api/auth/data-claim",
  parentAssessments: "/api/parent-assessments",
  checkins: "/api/checkins",
  weeklyReport: "/api/weekly-report",
  growthOverview: "/api/growth/overview",
  supervision: "/api/supervision",
  adminExport: "/api/admin/export",
  relationshipPilot: "/api/relationship-pilot",
  therapeuticAssessment: "/api/therapeutic-assessment",
  supportiveReview: "/api/supportive-review",
  researchAccess: "/api/research/access",
  researchAnalysis: "/api/research/analysis",
  productEvents: "/api/product-events",
  privacyRequests: "/api/privacy/requests",
  privacyDeleteMyData: "/api/privacy/delete-my-data",
  privacyAdminRequests: "/api/privacy/admin/requests",
  researchParticipants: "/api/research/participants",
  researchAssessmentCatalog: "/api/research/assessment-catalog",
  researchOperations: "/api/research/operations",
  researchGroupInsights: "/api/research/group-insights",
  researchQueues: "/api/research/queues",
  researchWorkItems: "/api/research/work-items",
  researchWorkItemMetrics: "/api/research/work-items/metrics",
  researchDeliveries: "/api/research/deliveries",
  contentGovernanceActive: "/api/content-review/active",
  contentGovernanceInventory: "/api/content-review/inventory",
  aiQaConfig: "/api/ai-qa/config",
  aiQaReleaseStatus: "/api/ai-qa/release/status",
  aiQaReleaseTransition: "/api/ai-qa/release/transition",
  aiQaReleaseRollback: "/api/ai-qa/release/rollback",
  aiQaReleaseEvidencePackages: "/api/ai-qa/release/evidence-packages",
  aiQaUseCases: "/api/ai-qa/use-cases",
  aiQaProviders: "/api/ai-qa/providers",
  aiQaProviderEvidence: "/api/ai-qa/providers/evidence",
  aiQaKnowledge: "/api/ai-qa/knowledge",
  aiQaKnowledgeRebuild: "/api/ai-qa/knowledge/rebuild",
  aiQaKnowledgeRetrieve: "/api/ai-qa/knowledge/retrieve",
  aiQaKnowledgeCandidates: "/api/ai-qa/knowledge/candidates",
  aiQaKnowledgeEvaluation: "/api/ai-qa/knowledge/evaluation/run",
  aiQaReviewCases: "/api/ai-qa/review-cases",
  aiQaSessions: "/api/ai-qa/sessions",
  offlineBenchmarks: "/api/research/benchmarks",
  researchMethodology: "/api/research/methodology",
  computationContract: "/api/research/computation-contract",
  securityControls: "/api/security",
  reliability: "/api/reliability",
  uxGovernance: "/api/ux-governance",
  operationsGovernance: "/api/operations-governance",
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
  commerceAdminOrders: "/api/commerce/admin/orders",
  commerceOrderRefundBase: "/api/commerce/orders/:id/refund",
  commerceEntitlementsMe: "/api/commerce/entitlements/me",
  commerceMockPay: "/api/commerce/mock/pay",
  contentMapNextStep: "/api/content-map/next-step",
  contentMapLibrary: "/api/content-map/library",
  contentMapPhrases: "/api/content-map/phrases",
  contentMapPosters: "/api/content-map/posters",
  contentMapScaleExplainers: "/api/content-map/scale-explainers",
  contentMapWritingFeedback: "/api/content-map/writing-feedback",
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
      const storedUser = wx.getStorageSync("auth_user");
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
    wx.removeStorageSync("auth_token");
    wx.removeStorageSync("auth_user");
    wx.removeStorageSync("safehome_dismissed_data_claim_id");
    wx.removeStorageSync("safehome:selectedTrainingCard");
    wx.removeStorageSync("safehome:latestTrainingRecommendation");
    wx.removeStorageSync("safehome:threeDayLightPlan");
    wx.removeStorageSync("safehome.quickCard.pending");
    wx.removeStorageSync("safehome.quickCard.pendingEvents");
    wx.removeStorageSync("safehome.channel");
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
    const pending = wx.getStorageSync(PENDING_LOGOUT_KEY);
    if (!pending || typeof pending !== "object" || !pending.user_id || !pending.requested_at) {
      wx.removeStorageSync(PENDING_LOGOUT_KEY);
      return null;
    }
    const requestedAt = Date.parse(pending.requested_at);
    if (!Number.isFinite(requestedAt) || Date.now() - requestedAt > PENDING_LOGOUT_MAX_AGE_MS) {
      wx.removeStorageSync(PENDING_LOGOUT_KEY);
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
    wx.setStorageSync(PENDING_LOGOUT_KEY, marker);
    return marker;
  }

  function clearPendingLogout() {
    wx.removeStorageSync(PENDING_LOGOUT_KEY);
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
      wx.setStorageSync("auth_token", result.token);
      wx.setStorageSync("auth_user", result.user || null);
      wx.removeStorageSync("safehome_anonymous_user_id");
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
      : wx.getStorageSync("auth_token") || "";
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
      if (authToken !== (wx.getStorageSync("auth_token") || "")) {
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
    if (authToken !== (wx.getStorageSync("auth_token") || "")) {
      reject({ code: "auth_session_changed", message: "登录状态已变化，请重新打开页面。", status: 409, retryable: false, path, method });
      return;
    }
    const statusCode = res.statusCode || 0;
    const payload = res.data;

    if (statusCode < 200 || statusCode >= 300) {
      const backendCode = String(payload && payload.error && payload.error.code || "");
      if (statusCode === 401 && backendCode !== "invalid_credentials"
          && authToken && authToken === (wx.getStorageSync("auth_token") || "")) {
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

    getShowcaseAccess() {
      return request(API_ENDPOINTS.showcaseAccess);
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
          wx.setStorageSync("auth_token", result.token);
          wx.setStorageSync("auth_user", result.user || null);
        }
        return result;
      });
    },

    // 昵称保存到账号，换手机登录也在；头像只存在手机上，不经过这里。
    // 用 POST：wx.request 和云托管调用都不接受 PATCH。
    updateMyNickname(nickname) {
      return request(API_ENDPOINTS.authMe, {
        method: "POST",
        data: { nickname },
        requiresAuth: true,
      }).then((result) => {
        if (result && result.user) wx.setStorageSync("auth_user", result.user);
        return result;
      });
    },

    // 总管理认领：云托管设了认领码、还没人认领时才开放；认领后旧登录失效，换成新的。
    getOwnerClaim() {
      return request(API_ENDPOINTS.authOwnerClaim, { requiresAuth: true });
    },

    claimOwner(code) {
      return request(API_ENDPOINTS.authOwnerClaim, {
        method: "POST",
        data: { code },
        requiresAuth: true,
      }).then((result) => {
        if (result && result.token) {
          wx.setStorageSync("auth_token", result.token);
          wx.setStorageSync("auth_user", result.user || null);
        }
        return result;
      });
    },

    // 总管理给微信登录的账号开、收研究员或督导资格；对方会退出登录，重新登录后生效。
    listAccounts(params = {}) {
      return request(`${API_ENDPOINTS.authAccounts}${queryString(params)}`, { requiresAuth: true });
    },

    changeAccountRole(userId, role) {
      return request(`${API_ENDPOINTS.authAccounts}/${encodeURIComponent(userId)}/role`, {
        method: "POST",
        data: { role },
        requiresAuth: true,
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

    bindWechatPhone(data) {
      return request(API_ENDPOINTS.authBindPhone, {
        method: "POST",
        data,
        requiresAuth: true,
      });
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
          wx.setStorageSync("auth_token", result.token);
          wx.setStorageSync("auth_user", result.user || null);
          wx.removeStorageSync("safehome_anonymous_user_id");
        }
        return result;
      });
    },

    logout() {
      const authToken = wx.getStorageSync("auth_token") || "";
      const authUser = wx.getStorageSync("auth_user") || null;
      return request(API_ENDPOINTS.authLogout, {
        method: "POST",
        authToken,
      }).then((result) => {
        clearPendingLogoutForUser(authUser && authUser.id);
        if ((wx.getStorageSync("auth_token") || "") && authToken !== wx.getStorageSync("auth_token")) {
          return { tokens_revoked: false, pending_logout: false, session_changed: true };
        }
        clearAuthSession();
        return { ...result, pending_logout: false };
      }).catch((error) => {
        if ((wx.getStorageSync("auth_token") || "") && authToken !== wx.getStorageSync("auth_token")) {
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

    listGoals(params = {}) {
      return request(`${API_ENDPOINTS.goals}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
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

    createEmotionThermometer(data) {
      return request(API_ENDPOINTS.emotionThermometer, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    getEmotionThermometerDay(params = {}) {
      return request(`${API_ENDPOINTS.emotionThermometerDay}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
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

    getProfileResult(id, params = {}) {
      return request(`${API_ENDPOINTS.profileResults}/${encodeURIComponent(id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getProfileVisuals(id, params = {}) {
      return request(`${API_ENDPOINTS.profileResults}/${encodeURIComponent(id)}/visuals${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getProfileStats(params = {}) {
      return request(`${API_ENDPOINTS.profileStats}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getProgressSummary(params = {}) {
      return request(`${API_ENDPOINTS.progressSummary}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getProfileTrend(params = {}) {
      return request(`${API_ENDPOINTS.profileTrend}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getTrainingEffectiveness(params = {}) {
      return request(`${API_ENDPOINTS.trainingEffectiveness}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    listMessages(params = {}) {
      return request(`${API_ENDPOINTS.messages}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getMessage(id, params = {}) {
      return request(`${API_ENDPOINTS.messages}/${encodeURIComponent(id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    markMessageRead(id, data = {}) {
      return request(`${API_ENDPOINTS.messages}/${encodeURIComponent(id)}/read`, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    markAllMessagesRead(data = {}) {
      return request(`${API_ENDPOINTS.messages}/read-all`, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    sendResearcherMessage(data) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      delete payload.idempotency_key;
      return request(API_ENDPOINTS.messages, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    createResearchDelivery(data, idempotencyKey) {
      return request(API_ENDPOINTS.researchDeliveries, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    saveResearchDelivery(id, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.researchDeliveries}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    runResearchDeliveryAction(id, action, expectedVersion, idempotencyKey, extra = {}) {
      return request(`${API_ENDPOINTS.researchDeliveries}/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {
        method: "POST",
        data: { expected_version: expectedVersion, ...extra },
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    listResearchDeliveries(enrollmentId, params = {}) {
      return request(`${API_ENDPOINTS.researchDeliveries}${queryString({ enrollment_id: enrollmentId, ...params })}`, {
        requiresAuth: true,
      });
    },

    listProfileFollowups(id, params = {}) {
      return request(`${API_ENDPOINTS.profileResults}/${encodeURIComponent(id)}/followups${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    createProfileFollowup(id, data) {
      return request(`${API_ENDPOINTS.profileResults}/${encodeURIComponent(id)}/followups`, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    listProfileSandplay(id, params = {}) {
      return request(`${API_ENDPOINTS.profileResults}/${encodeURIComponent(id)}/sandplay${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    createProfileSandplay(id, data) {
      return request(`${API_ENDPOINTS.profileResults}/${encodeURIComponent(id)}/sandplay`, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
    },

    checkRisk(data) {
      return request(API_ENDPOINTS.riskCheck, {
        method: "POST",
        data,
      });
    },

    listRiskReviews(params = {}) {
      return request(`${API_ENDPOINTS.riskReview}${queryString(params)}`);
    },

    updateRiskReview(id, data) {
      return request(`${API_ENDPOINTS.riskReview}/${encodeURIComponent(id)}/review`, {
        method: "POST",
        data,
      });
    },

    getModelInfo() {
      return request(API_ENDPOINTS.modelInfo);
    },

    listCards() {
      return request(API_ENDPOINTS.cards);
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

    listFeedbackLedgerEntries(params = {}) {
      return request(`${API_ENDPOINTS.feedbackLedger}${queryString(params)}`, { requiresAuth: true });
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

    getTrainingRecommendationSnapshot(snapshotId) {
      return request(`${API_ENDPOINTS.trainingRecommendationSnapshots}/${encodeURIComponent(snapshotId)}`, { requiresAuth: true });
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

    // 导出研究数据（只有总管理）：返回 CSV 文本，页面写成文件后用微信发出去。
    exportResearchCsv(params = {}) {
      return request(`${API_ENDPOINTS.adminExport}${queryString(params)}`, { requiresAuth: true, rawText: true });
    },

    // 人工支持请求（督导和总管理）：看原文和联系方式、接单、回复参与者、结束。
    getSupervisionForReviewer(requestId) {
      return request(`${API_ENDPOINTS.supervision}/${encodeURIComponent(requestId)}/reviewer`, { requiresAuth: true });
    },

    actOnSupervision(requestId, action, data = {}) {
      return request(`${API_ENDPOINTS.supervision}/${encodeURIComponent(requestId)}/${action}`, {
        method: "POST", data, requiresAuth: true,
      });
    },

    // 删除申请审核（督导和总管理）：受理、退回、预览范围、批准、试运行和正式执行。
    listPrivacyRequestsForReview(params = {}) {
      return request(`${API_ENDPOINTS.privacyAdminRequests}${queryString(params)}`, { requiresAuth: true });
    },

    getPrivacyRequestForReview(requestId) {
      return request(`${API_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}`, { requiresAuth: true });
    },

    transitionPrivacyRequest(requestId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/transition`, {
        method: "POST", data, idempotencyKey, requiresAuth: true,
      });
    },

    previewPrivacyRequest(requestId) {
      return request(`${API_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/preview`, { requiresAuth: true });
    },

    approvePrivacyRequest(requestId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/approvals`, {
        method: "POST", data, idempotencyKey, requiresAuth: true,
      });
    },

    executePrivacyRequest(requestId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/execute`, {
        method: "POST", data, idempotencyKey, requiresAuth: true,
      });
    },

    getResearchQueue(params = {}) {
      return request(`${API_ENDPOINTS.researchQueues}${queryString(params)}`, { requiresAuth: true });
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

    listCourses() {
      return request(API_ENDPOINTS.courses);
    },

    getCourse(id) {
      return request(endpointWithId(API_ENDPOINTS.courseDetailBase, id));
    },

    getCourseProgress(id) {
      return request(endpointWithId(API_ENDPOINTS.courseProgressBase, id), { requiresAuth: true });
    },

    saveCourseProgress(id, data) {
      return request(endpointWithId(API_ENDPOINTS.courseProgressBase, id), {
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

    getAssessmentProfilePosition(id, params = {}) {
      return request(`${endpointWithId(API_ENDPOINTS.assessmentProfilePositionBase, id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    getAssessmentExploratoryAnalysis(id, params = {}) {
      return request(`${endpointWithId(API_ENDPOINTS.assessmentExploratoryAnalysisBase, id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    createRelationshipEnrollment(data) {
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    listRelationshipEnrollments() {
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments`, { requiresAuth: true });
    },

    getRelationshipEnrollment(id) {
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(id)}`, { requiresAuth: true });
    },

    createRelationshipReport(enrollmentId) {
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/report`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    getRelationshipReport(id) {
      return request(`${API_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}`, { requiresAuth: true });
    },

    saveRelationshipHypothesisFeedback(id, hypothesisIndex, response) {
      return request(`${API_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}/hypotheses/${encodeURIComponent(hypothesisIndex)}`, {
        method: "PUT",
        data: { response },
        requiresAuth: true,
      });
    },

    confirmRelationshipReport(id) {
      return request(`${API_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}/confirm`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    updateRelationshipReport(id, data) {
      return request(`${API_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}`, {
        method: "PATCH",
        data,
        requiresAuth: true,
      });
    },

    sendRelationshipReport(id) {
      return request(`${API_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}/send`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    createRelationshipTask(enrollmentId, data) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      delete payload.idempotency_key;
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/tasks`, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getRelationshipResearchDashboard() {
      return request(`${API_ENDPOINTS.relationshipPilot}/researcher/dashboard`, { requiresAuth: true });
    },

    getResearchCapabilities() {
      return request(`${API_ENDPOINTS.researchAccess}/capabilities`, { requiresAuth: true });
    },

    getResearchAnalysisJobs(params = {}) {
      return request(`${API_ENDPOINTS.researchAnalysis}/jobs${queryString(params)}`, { requiresAuth: true });
    },
    getResearchAnalysisCatalog() {
      return request(`${API_ENDPOINTS.researchAnalysis}/catalog`, { requiresAuth: true });
    },

    getResearchAnalysisJob(jobId) {
      return request(`${API_ENDPOINTS.researchAnalysis}/jobs/${encodeURIComponent(jobId)}`, { requiresAuth: true });
    },

    createResearchAnalysisSnapshot(data) {
      return request(`${API_ENDPOINTS.researchAnalysis}/snapshots`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    createResearchAnalysisJob(data, idempotencyKey) {
      return request(`${API_ENDPOINTS.researchAnalysis}/jobs`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    getResearchOperations() {
      return request(API_ENDPOINTS.researchOperations, { requiresAuth: true });
    },

    getResearchGroupInsights(windowDays) {
      return request(`${API_ENDPOINTS.researchGroupInsights}${queryString({ window_days: windowDays })}`, { requiresAuth: true });
    },

    getResearchParticipants(params = {}) {
      return request(`${API_ENDPOINTS.researchParticipants}${queryString(params)}`, { requiresAuth: true });
    },

    getResearchParticipant(userId) {
      return request(`${API_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}`, { requiresAuth: true });
    },

    getResearchParticipantModule(userId, moduleKey, params = {}) {
      return request(`${API_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/modules/${encodeURIComponent(moduleKey)}${queryString(params)}`, { requiresAuth: true });
    },

    // 和测一测给用户看的是同一份量表清单，加了量表这里自动跟着多。
    getResearchAssessmentCatalog() {
      return request(API_ENDPOINTS.researchAssessmentCatalog, { requiresAuth: true });
    },

    getResearchParticipantAssessment(userId, resultId) {
      return request(`${API_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/assessments/${encodeURIComponent(resultId)}`, { requiresAuth: true });
    },

    listResearchAssessmentInvitations(userId) {
      return request(`${API_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/assessment-invitations`, { requiresAuth: true });
    },

    sendResearchAssessmentInvitation(userId, worksheetId) {
      return request(`${API_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/assessment-invitations`, {
        method: "POST",
        data: { worksheet_id: worksheetId },
        requiresAuth: true,
      });
    },

    listResearchAssignments(params = {}) {
      return request(`${API_ENDPOINTS.researchAccess}/assignments${queryString(params)}`, { requiresAuth: true });
    },

    claimResearchEnrollment(enrollmentId, idempotencyKey) {
      return request(`${API_ENDPOINTS.researchAccess}/enrollments/${encodeURIComponent(enrollmentId)}/claim`, {
        method: "POST",
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    createRelationshipResearchNote(enrollmentId, data) {
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/notes`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    createRelationshipNarrative(enrollmentId, data = {}) {
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/narrative`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    confirmRelationshipNarrative(id) {
      return request(`${API_ENDPOINTS.relationshipPilot}/narratives/${encodeURIComponent(id)}/confirm`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    getRelationshipNarrative(id) {
      return request(`${API_ENDPOINTS.relationshipPilot}/narratives/${encodeURIComponent(id)}`, { requiresAuth: true });
    },

    createRelationshipLongitudinal(enrollmentId, data) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      delete payload.idempotency_key;
      return request(`${API_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/longitudinal`, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getRelationshipGrowth(params = {}) {
      return request(`${API_ENDPOINTS.relationshipPilot}/growth${queryString(params)}`, { requiresAuth: true });
    },

  listTherapeuticAssessmentCases() {
    return request(`${API_ENDPOINTS.therapeuticAssessment}/cases`, { requiresAuth: true });
  },

  listTherapeuticAssessmentAuthorizations(userId = "") {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/competency/authorizations${queryString(userId ? { user_id: userId } : {})}`,
      { requiresAuth: true },
    );
  },

  getTherapeuticAssessmentAuthorizationStatus(caseId, taskCode) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/competency/effective${queryString({
        case_id: caseId,
        task_code: taskCode,
      })}`,
      { requiresAuth: true },
    );
  },

  createTherapeuticAssessmentAuthorization(data, idempotencyKey) {
    return request(`${API_ENDPOINTS.therapeuticAssessment}/competency/authorizations`, {
      method: "POST",
      data,
      idempotencyKey,
      requiresAuth: true,
    });
  },

  revokeTherapeuticAssessmentAuthorization(authorizationId, data, idempotencyKey) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/competency/authorizations/${encodeURIComponent(authorizationId)}/revoke`,
      { method: "PATCH", data, idempotencyKey, requiresAuth: true },
    );
  },

  getTherapeuticAssessmentQualityRuntime() {
    return request(`${API_ENDPOINTS.therapeuticAssessment}/quality/runtime`, { requiresAuth: true });
  },

  listTherapeuticAssessmentQualityReviews(params = {}) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/quality/reviews${queryString(params)}`,
      { requiresAuth: true },
    );
  },

  claimTherapeuticAssessmentQualityReview(reviewId, expectedVersion, idempotencyKey) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/quality/reviews/${encodeURIComponent(reviewId)}/claim`,
      {
        method: "POST",
        data: { expected_version: expectedVersion },
        idempotencyKey,
        requiresAuth: true,
      },
    );
  },

  completeTherapeuticAssessmentQualityReview(reviewId, data, idempotencyKey) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/quality/reviews/${encodeURIComponent(reviewId)}/complete`,
      { method: "POST", data, idempotencyKey, requiresAuth: true },
    );
  },

  createTherapeuticAssessmentQualityIncident(caseId, data, idempotencyKey) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/quality-incidents`,
      { method: "POST", data, idempotencyKey, requiresAuth: true },
    );
  },

  listTherapeuticAssessmentQualityIncidents(params = {}) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/quality/incidents${queryString(params)}`,
      { requiresAuth: true },
    );
  },

  analyzeTherapeuticAssessmentQualityIncident(incidentId, data, idempotencyKey) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/quality/incidents/${encodeURIComponent(incidentId)}/impact-analysis`,
      { method: "POST", data, idempotencyKey, requiresAuth: true },
    );
  },

  resolveTherapeuticAssessmentQualityIncident(incidentId, data, idempotencyKey) {
    return request(
      `${API_ENDPOINTS.therapeuticAssessment}/quality/incidents/${encodeURIComponent(incidentId)}/resolve`,
      { method: "POST", data, idempotencyKey, requiresAuth: true },
    );
  },

    getSupportiveReviewGuide() {
      return request(`${API_ENDPOINTS.supportiveReview}/guide`, { requiresAuth: true });
    },

    listSupportiveReviews() {
      return request(`${API_ENDPOINTS.supportiveReview}/reviews`, { requiresAuth: true });
    },

    createSupportiveReview(data, idempotencyKey) {
      return request(`${API_ENDPOINTS.supportiveReview}/reviews`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    getSupportiveReview(reviewId) {
      return request(`${API_ENDPOINTS.supportiveReview}/reviews/${encodeURIComponent(reviewId)}`, { requiresAuth: true });
    },

    updateSupportiveReview(reviewId, data) {
      return request(`${API_ENDPOINTS.supportiveReview}/reviews/${encodeURIComponent(reviewId)}`, {
        method: "PATCH",
        data,
        requiresAuth: true,
      });
    },

    deleteSupportiveReview(reviewId) {
      return request(`${API_ENDPOINTS.supportiveReview}/reviews/${encodeURIComponent(reviewId)}`, {
        method: "DELETE",
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentServiceLevels() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/service-levels`, { requiresAuth: true });
    },

    getTherapeuticAssessmentAdultLaunchScope() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/launch-scope`, { requiresAuth: true });
    },

    getTherapeuticAssessmentChildPolicy() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/child-safeguards`, { requiresAuth: true });
    },

    getTherapeuticAssessmentChildSafeguard(caseId) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/child-safeguards`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentMultiPartyPolicy() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/multi-party-safeguards`, { requiresAuth: true });
    },

    getTherapeuticAssessmentMultiPartySafeguard(caseId) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/multi-party-safeguards`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentAiAssistPolicy() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/ai-assist`, { requiresAuth: true });
    },

    getTherapeuticAssessmentMethodLibrary() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/method-library`, { requiresAuth: true });
    },

    getTherapeuticAssessmentResearchProtocol() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/research-protocol`, { requiresAuth: true });
    },

    previewTherapeuticAssessmentResearchExport(purpose) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/research-export/preview`, {
        method: "POST",
        data: { purpose },
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentPilotEvidence(stageId) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/pilot-evidence/${encodeURIComponent(stageId)}`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentLaunchScreening(caseId) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/launch-screenings/latest`,
        { requiresAuth: true },
      );
    },

    submitTherapeuticAssessmentLaunchScreening(caseId, data, idempotencyKey) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/launch-screenings`,
        {
          method: "POST",
          data,
          header: { "Idempotency-Key": idempotencyKey },
          requiresAuth: true,
        },
      );
    },

    getTherapeuticAssessmentProductionContract() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/production-contract`, { requiresAuth: true });
    },

    listTherapeuticAssessmentWorkQueue(status = "") {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/work-queue${status ? `?status=${encodeURIComponent(status)}` : ""}`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentQueueRuntime() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/work-queue/runtime`, { requiresAuth: true });
    },

    listTherapeuticAssessmentDutyShifts(userId = "") {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/duty-shifts${userId ? `?user_id=${encodeURIComponent(userId)}` : ""}`,
        { requiresAuth: true },
      );
    },

    listPublicationCandidates(status = "", channel = "") {
      const query = [];
      if (status) query.push(`status=${encodeURIComponent(status)}`);
      if (channel) query.push(`channel=${encodeURIComponent(channel)}`);
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/publication-candidates${query.length ? `?${query.join("&")}` : ""}`,
        { requiresAuth: true },
      );
    },

    recoverPublicationCandidate(candidateId, data, idempotencyKey) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/publication-candidates/${encodeURIComponent(candidateId)}/recover`,
        {
          method: "POST",
          data,
          header: { "Idempotency-Key": idempotencyKey },
          requiresAuth: true,
        },
      );
    },

    withdrawPublicationCandidate(candidateId, data, idempotencyKey) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/publication-candidates/${encodeURIComponent(candidateId)}/withdraw`,
        {
          method: "POST",
          data,
          header: { "Idempotency-Key": idempotencyKey },
          requiresAuth: true,
        },
      );
    },

    createTherapeuticAssessmentCase(data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    updateTherapeuticAssessmentScope(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/scope`, {
        method: "PATCH",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    transitionTherapeuticAssessment(caseId, action, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/${action}`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    transitionTherapeuticAssessmentState(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/transitions`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentLifecycle(caseId) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/lifecycle`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentLifecycleMetrics() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/lifecycle/metrics`, {
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentProductionGate() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/production-gate`, {
        requiresAuth: true,
      });
    },

    evaluateTherapeuticAssessmentProductionGate(idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/production-gate/evaluate`, {
        method: "POST",
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    listTherapeuticAssessmentReleaseEvidence() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/production-gate/evidence`, {
        requiresAuth: true,
      });
    },

    listTherapeuticAssessmentEvidence(caseId) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/evidence`, {
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentResearcherWorkbench(caseId, params = {}) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/researcher-workbench${queryString(params)}`,
        { requiresAuth: true },
      );
    },

    saveTherapeuticAssessmentResearcherDraft(caseId, data, idempotencyKey) {
      return request(
        `${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/researcher-workbench/draft`,
        {
          method: "PUT",
          data,
          header: { "Idempotency-Key": idempotencyKey },
          requiresAuth: true,
        },
      );
    },

    updateTherapeuticAssessmentQuestion(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/question`, {
        method: "PATCH",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentEvidence(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/evidence`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentDataItem(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/data-items`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    updateTherapeuticAssessmentDataConsent(itemId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/data-items/${encodeURIComponent(itemId)}/consent`, {
        method: "PATCH",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentParticipantDraft(caseId, stepId) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/participant-drafts/${encodeURIComponent(stepId)}`, {
        requiresAuth: true,
      });
    },

    saveTherapeuticAssessmentParticipantDraft(caseId, stepId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/participant-drafts/${encodeURIComponent(stepId)}`, {
        method: "PUT",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    respondToTherapeuticAssessmentFeedback(feedbackId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/feedback-versions/${encodeURIComponent(feedbackId)}/responses`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentSafetyStatus() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/safety/status`, { requiresAuth: true });
    },

    getTherapeuticAssessmentStopRecoveryStatus() {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/stop-recovery/status`, { requiresAuth: true });
    },

    configureTherapeuticAssessmentResponsibilityChain(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/responsibility-chain`, {
        method: "PUT",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentSafetySignal(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/safety-signals`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    resolveTherapeuticAssessmentSafetyEvent(eventId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/safety-events/${encodeURIComponent(eventId)}/resolve`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    restoreTherapeuticAssessmentRuntime(data) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/safety/runtime/restore`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentAction(caseId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/actions`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    updateTherapeuticAssessmentAction(actionId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/actions/${encodeURIComponent(actionId)}`, {
        method: "PATCH",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentActionFollowup(actionId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.therapeuticAssessment}/actions/${encodeURIComponent(actionId)}/followups`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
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

    createSupervision(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(API_ENDPOINTS.supervision, {
        method: "POST",
        data: withDefaultUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getResearchQueue(params = {}) {
      return request(`${API_ENDPOINTS.researchQueues}${queryString(params)}`, { requiresAuth: true });
    },

    getResearchWorkItem(id) {
      return request(`${API_ENDPOINTS.researchWorkItems}/${encodeURIComponent(id)}`, { requiresAuth: true });
    },

    actOnResearchWorkItem(id, data) {
      const idempotencyKey = data.idempotency_key || "";
      return request(`${API_ENDPOINTS.researchWorkItems}/${encodeURIComponent(id)}/actions`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getResearchWorkItemMetrics(params = {}) {
      return request(`${API_ENDPOINTS.researchWorkItemMetrics}${queryString(params)}`, { requiresAuth: true });
    },

    getActiveContentDescriptor(contentType, itemId) {
      return request(`${API_ENDPOINTS.contentGovernanceActive}/${encodeURIComponent(contentType)}/${encodeURIComponent(itemId)}`);
    },

    getAiQaConfig() {
      return request(API_ENDPOINTS.aiQaConfig);
    },

    getAiQaReleaseStatus() {
      return request(API_ENDPOINTS.aiQaReleaseStatus, { requiresAuth: true });
    },

    transitionAiQaRelease(data, idempotencyKey) {
      return request(API_ENDPOINTS.aiQaReleaseTransition, {
        method: "POST",
        data,
        requiresAuth: true,
        header: { "Idempotency-Key": idempotencyKey },
      });
    },

    rollbackAiQaRelease(data, idempotencyKey) {
      return request(API_ENDPOINTS.aiQaReleaseRollback, {
        method: "POST",
        data,
        requiresAuth: true,
        header: { "Idempotency-Key": idempotencyKey },
      });
    },

    createAiQaReleaseEvidencePackage() {
      return request(API_ENDPOINTS.aiQaReleaseEvidencePackages, {
        method: "POST",
        requiresAuth: true,
      });
    },

    getAiQaUseCases() {
      return request(API_ENDPOINTS.aiQaUseCases);
    },

    listAiQaSessions() {
      return request(API_ENDPOINTS.aiQaSessions, { requiresAuth: true });
    },

    createAiQaSession(data) {
      return request(API_ENDPOINTS.aiQaSessions, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    getAiQaSession(sessionId) {
      return request(`${API_ENDPOINTS.aiQaSessions}/${encodeURIComponent(sessionId)}`, {
        requiresAuth: true,
      });
    },

    sendAiQaMessage(sessionId, data) {
      return request(
        `${API_ENDPOINTS.aiQaSessions}/${encodeURIComponent(sessionId)}/messages`,
        {
          method: "POST",
          data,
          requiresAuth: true,
        }
      );
    },

    deleteAiQaSession(sessionId) {
      return request(`${API_ENDPOINTS.aiQaSessions}/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        requiresAuth: true,
      });
    },

    getAiProviderSelection() {
      return request(API_ENDPOINTS.aiQaProviders, { requiresAuth: true });
    },

    getAiProviderEvidence() {
      return request(API_ENDPOINTS.aiQaProviderEvidence, { requiresAuth: true });
    },

    getAiKnowledgeInventory() {
      return request(API_ENDPOINTS.aiQaKnowledge, { requiresAuth: true });
    },

    rebuildAiKnowledge() {
      return request(API_ENDPOINTS.aiQaKnowledgeRebuild, {
        method: "POST",
        requiresAuth: true,
      });
    },

    retrieveAiKnowledge(query, method = "hybrid") {
      return request(`${API_ENDPOINTS.aiQaKnowledgeRetrieve}${queryString({
        query,
        method,
        audience: "researcher",
      })}`, { requiresAuth: true });
    },

    registerAiKnowledgeCandidate(data, idempotencyKey) {
      return request(API_ENDPOINTS.aiQaKnowledgeCandidates, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    recordAiProviderEvidence(data, idempotencyKey) {
      return request(API_ENDPOINTS.aiQaProviderEvidence, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    verifyAiProviderEvidence(evidenceId, data, idempotencyKey) {
      return request(`${API_ENDPOINTS.aiQaProviderEvidence}/${encodeURIComponent(evidenceId)}/verify`, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    listAiQaReviewCases(params = {}) {
      return request(`${API_ENDPOINTS.aiQaReviewCases}${queryString(params)}`, {
        requiresAuth: true,
      });
    },

    getAiQaReviewCase(caseId) {
      return request(
        `${API_ENDPOINTS.aiQaReviewCases}/${encodeURIComponent(caseId)}`,
        { requiresAuth: true },
      );
    },

    decideAiQaReviewCase(caseId, data, idempotencyKey) {
      return request(
        `${API_ENDPOINTS.aiQaReviewCases}/${encodeURIComponent(caseId)}/decisions`,
        {
          method: "POST",
          data,
          header: { "Idempotency-Key": idempotencyKey },
          requiresAuth: true,
        },
      );
    },

    getOfflineBenchmarkConfig() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/config`, { requiresAuth: true });
    },

    getOfflineModelCandidates() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/model-candidates`, { requiresAuth: true });
    },

    listOfflineModelVersions() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/model-versions`, { requiresAuth: true });
    },

    listOfflineModelShadowRuns() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/shadow-runs`, { requiresAuth: true });
    },

    listOfflineModelReviewQueue() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/shadow-review-queue`, { requiresAuth: true });
    },

    getOfflineModelMonitoring() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/monitoring`, { requiresAuth: true });
    },

    getOfflineModelReleaseGate() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/release-gate`, { requiresAuth: true });
    },

    listOfflineBenchmarkRuns() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/runs`, { requiresAuth: true });
    },

    getGroupNetworkAnalysisPolicy() {
      return request(`${API_ENDPOINTS.offlineBenchmarks}/network-policy`, { requiresAuth: true });
    },

    // 内容清单（只读）：训练卡、量表、规则等的当前版本和审核状态。
    getContentInventory() {
      return request(API_ENDPOINTS.contentGovernanceInventory, { requiresAuth: true });
    },

    getResearchMethodologyConfig() {
      return request(`${API_ENDPOINTS.researchMethodology}/config`, { requiresAuth: true });
    },

    listResearchMethodologyVersions() {
      return request(`${API_ENDPOINTS.researchMethodology}/versions`, { requiresAuth: true });
    },

    syncResearchMethodologyVersion() {
      return request(`${API_ENDPOINTS.researchMethodology}/versions/sync`, { method: "POST", data: {}, requiresAuth: true });
    },

    runResearchMethodologyChecks(versionId) {
      return request(`${API_ENDPOINTS.researchMethodology}/checks/run`, { method: "POST", data: { version_id: versionId }, requiresAuth: true });
    },

    getResearchMethodologyPublicStatus() {
      return request(`${API_ENDPOINTS.researchMethodology}/public-status`);
    },

    getComputationContractPublicStatus() {
      return request(`${API_ENDPOINTS.computationContract}/public-status`);
    },

    getSecurityPublicStatus() {
      return request(`${API_ENDPOINTS.securityControls}/public-status`);
    },

    getReliabilityPublicStatus() {
      return request(`${API_ENDPOINTS.reliability}/public-status`);
    },

    getUXGovernancePublicStatus() {
      return request(`${API_ENDPOINTS.uxGovernance}/public-status`);
    },

    getOperationsGovernancePublicStatus() {
      return request(`${API_ENDPOINTS.operationsGovernance}/public-status`);
    },

    getParentAssessmentResult(id, params = {}) {
      return request(`${API_ENDPOINTS.parentAssessments}/${encodeURIComponent(id)}${queryString(withDefaultUser(params))}`, { requiresAuth: true });
    },

    createParentReportAction(id, data) {
      return request(`${API_ENDPOINTS.parentAssessments}/${encodeURIComponent(id)}/actions`, {
        method: "POST",
        data: withDefaultUser(data),
        requiresAuth: true,
      });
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

    getDeepReportPreview() {
      return request(API_ENDPOINTS.deepReportPreview, { requiresAuth: true });
    },

    generateDeepReport() {
      return request(API_ENDPOINTS.deepReport, {
        method: "POST",
        data: {},
        requiresAuth: true,
      });
    },

    getLatestDeepReport() {
      return request(API_ENDPOINTS.deepReportLatest, { requiresAuth: true });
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

    listAdminOrders(params = {}) {
      return request(`${API_ENDPOINTS.commerceAdminOrders}${queryString(params)}`, {
        requiresAuth: true,
      });
    },

    refundCommerceOrder(orderId, reason = "") {
      return request(endpointWithId(API_ENDPOINTS.commerceOrderRefundBase, orderId), {
        method: "POST",
        data: { reason: String(reason || "") },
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

    getPosterManifest() {
      return request(API_ENDPOINTS.contentMapPosters);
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

    buildAdminExportUrl(params = {}) {
      return `${httpBaseUrl}${API_ENDPOINTS.adminExport}${queryString(params)}`;
    },
  };
  const consentFeatures = {
    createGoal: "goal", createDiary: "diary", createCheckin: "checkin",
    createEmotionThermometer: "thermometer", createSupervision: "supervision",
    createProfile: "assessment", createAssessmentResult: "assessment",
    createProgramEntry: "program", createRelationshipEnrollment: "relationship",
    createRelationshipTask: "relationship",
  };
  Object.entries(consentFeatures).forEach(([name, feature]) => {
    const submit = client[name];
    client[name] = async (...args) => {
      const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
      const page = pages[pages.length - 1];
      if (!page) throw { code: "consent_required", message: "请在对应功能页面阅读知情说明后再提交。" };
      const { ensureServiceConsent } = require("../utils/serviceConsent");
      if (!await ensureServiceConsent(page, client, feature)) {
        throw { code: "consent_declined", message: "尚未同意本功能的数据处理说明，本次内容未提交。" };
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
