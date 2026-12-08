// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../../services/api");
const { getAnonymousUserId } = require("../../../services/userIdentity");
const { captureAuthSession, isCurrentAuthSession } = require("../../../utils/authGuard");

const PILOT_ENDPOINTS = {
  showcaseAccess: "/api/showcase-access",
  courses: "/api/courses",
  courseDetailBase: "/api/courses/:id",
  courseProgressBase: "/api/courses/:id/progress",
  relationshipPilot: "/api/relationship-pilot",
};

function queryString(params = {}) {
  const query = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== "")
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join("&");
  return query ? `?${query}` : "";
}

function endpointWithId(template, id) {
  return template.replace(":id", encodeURIComponent(id));
}

function getCurrentUserId(fallbackId) {
  try {
    const stored = typeof wx !== "undefined" && wx.getStorageSync ? wx.getStorageSync("auth_user") : null;
    if (stored && stored.id) return stored.id;
    if (typeof stored === "string" && stored) {
      const parsed = JSON.parse(stored);
      if (parsed && parsed.id) return parsed.id;
    }
  } catch (_error) {
    // 忽略本机存储读取异常
  }
  return fallbackId || getAnonymousUserId();
}

function resolveMediaUrlWithBase(rawUrl, baseApi) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  if (/^(https?:\/\/|cloud:\/\/)/i.test(raw)) return raw;
  if (!raw.startsWith("/")) return "";
  if (baseApi && typeof baseApi.getDebugConfig === "function") {
    const cfg = baseApi.getDebugConfig() || {};
    const root = String(
      (cfg.useLocalHttp ? cfg.localHttpBaseUrl : cfg.httpBaseUrl)
      || cfg.httpBaseUrl
      || cfg.localHttpBaseUrl
      || "",
    ).trim();
    if (root) {
      return `${root.replace(/\/+$/, "")}/${raw.replace(/^\/+/, "")}`;
    }
  }
  if (baseApi && typeof baseApi.buildMediaUrl === "function") {
    return String(baseApi.buildMediaUrl(raw) || "");
  }
  return "";
}

function resolveMediaUrl(rawUrl, options = {}) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  if (/^(https?:\/\/|cloud:\/\/)/i.test(raw)) return raw;
  if (!raw.startsWith("/")) return "";
  return resolveMediaUrlWithBase(raw, createSafeHomeApi(options));
}

function createPilotApi(options = {}) {
  const base = createSafeHomeApi(options);
  const request = base.request;
  const fallbackUserId = options.defaultUserId || getAnonymousUserId();

  function withUser(data = {}) {
    return { ...data, user_id: data.user_id || getCurrentUserId(fallbackUserId) };
  }

  const client = {
    ...base,

    resolveMediaUrl(rawUrl) {
      return resolveMediaUrlWithBase(rawUrl, base);
    },

    getShowcaseAccess() {
      return request(PILOT_ENDPOINTS.showcaseAccess);
    },

    // -------- 主题音视频短课（Courses） --------
    listCourses() {
      return request(PILOT_ENDPOINTS.courses);
    },

    getCourse(id) {
      return request(endpointWithId(PILOT_ENDPOINTS.courseDetailBase, id));
    },

    getCourseProgress(id) {
      return request(endpointWithId(PILOT_ENDPOINTS.courseProgressBase, id), { requiresAuth: true });
    },

    saveCourseProgress(id, data = {}) {
      return request(endpointWithId(PILOT_ENDPOINTS.courseProgressBase, id), {
        method: "POST",
        data: withUser(data),
        requiresAuth: true,
      });
    },

    // -------- 关系探索校园试点（Relationship Pilot） --------
    createRelationshipEnrollment(data) {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/enrollments`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    listRelationshipEnrollments() {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/enrollments`, { requiresAuth: true });
    },

    getRelationshipEnrollment(id) {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(id)}`, {
        requiresAuth: true,
      });
    },

    createRelationshipReport(enrollmentId) {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/report`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    getRelationshipReport(id) {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}`, {
        requiresAuth: true,
      });
    },

    saveRelationshipHypothesisFeedback(id, hypothesisIndex, response) {
      return request(
        `${PILOT_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}/hypotheses/${encodeURIComponent(hypothesisIndex)}`,
        {
          method: "PUT",
          data: { response },
          requiresAuth: true,
        },
      );
    },

    createRelationshipTask(enrollmentId, data = {}) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      delete payload.idempotency_key;
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/tasks`, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getRelationshipNarrative(id) {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/narratives/${encodeURIComponent(id)}`, {
        requiresAuth: true,
      });
    },

    createRelationshipLongitudinal(enrollmentId, data = {}) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      delete payload.idempotency_key;
      return request(
        `${PILOT_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/longitudinal`,
        {
          method: "POST",
          data: payload,
          header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
          requiresAuth: true,
        },
      );
    },

    getRelationshipGrowth(params = {}) {
      return request(`${PILOT_ENDPOINTS.relationshipPilot}/growth${queryString(params)}`, {
        requiresAuth: true,
      });
    },
  };

  // 与主包知情说明保持一致：关系试点报名与任务提交前均校验 relationship 数据处理同意
  const consentFeatures = {
    createRelationshipEnrollment: "relationship",
    createRelationshipTask: "relationship",
  };
  Object.entries(consentFeatures).forEach(([name, feature]) => {
    const submit = client[name];
    if (typeof submit !== "function") return;
    client[name] = async (...args) => {
      const session = captureAuthSession();
      const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
      const page = pages[pages.length - 1];
      if (!page) throw { code: "consent_required", message: "请在对应功能页面阅读知情说明后再提交。" };
      const { ensureServiceConsent } = require("../../../utils/serviceConsent");
      if (!(await ensureServiceConsent(page, client, feature))) {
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
  PILOT_ENDPOINTS,
  createPilotApi,
  resolveMediaUrl,
};
