// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../../services/api");

const TA_ENDPOINTS = {
  therapeuticAssessment: "/api/therapeutic-assessment",
  supportiveReview: "/api/supportive-review",
};

function queryString(params = {}) {
  const query = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== "")
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join("&");
  return query ? `?${query}` : "";
}

function createTaApi(options = {}) {
  const base = createSafeHomeApi(options);
  const request = base.request;

  return {
    ...base,

    // -------- 自助支持性复盘（Supportive Review） --------
    getSupportiveReviewGuide() {
      return request(`${TA_ENDPOINTS.supportiveReview}/guide`, { requiresAuth: true });
    },

    listSupportiveReviews() {
      return request(`${TA_ENDPOINTS.supportiveReview}/reviews`, { requiresAuth: true });
    },

    createSupportiveReview(data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.supportiveReview}/reviews`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getSupportiveReview(reviewId) {
      return request(`${TA_ENDPOINTS.supportiveReview}/reviews/${encodeURIComponent(reviewId)}`, {
        requiresAuth: true,
      });
    },

    updateSupportiveReview(reviewId, data) {
      return request(`${TA_ENDPOINTS.supportiveReview}/reviews/${encodeURIComponent(reviewId)}`, {
        method: "PATCH",
        data,
        requiresAuth: true,
      });
    },

    deleteSupportiveReview(reviewId) {
      return request(`${TA_ENDPOINTS.supportiveReview}/reviews/${encodeURIComponent(reviewId)}`, {
        method: "DELETE",
        requiresAuth: true,
      });
    },

    // -------- 协作式评估（Therapeutic Assessment） --------
    listTherapeuticAssessmentCases() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases`, { requiresAuth: true });
    },

    createTherapeuticAssessmentCase(data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    updateTherapeuticAssessmentScope(caseId, data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/scope`, {
        method: "PATCH",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    updateTherapeuticAssessmentQuestion(caseId, data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/question`, {
        method: "PATCH",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    transitionTherapeuticAssessment(caseId, action, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/${encodeURIComponent(action)}`,
        {
          method: "POST",
          data,
          header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
          requiresAuth: true,
        },
      );
    },

    listTherapeuticAssessmentEvidence(caseId) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/evidence`, {
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentEvidence(caseId, data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/evidence`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentParticipantDraft(caseId, stepId) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/participant-drafts/${encodeURIComponent(stepId)}`,
        { requiresAuth: true },
      );
    },

    saveTherapeuticAssessmentParticipantDraft(caseId, stepId, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/participant-drafts/${encodeURIComponent(stepId)}`,
        {
          method: "PUT",
          data,
          header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
          requiresAuth: true,
        },
      );
    },

    respondToTherapeuticAssessmentFeedback(feedbackId, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/feedback-versions/${encodeURIComponent(feedbackId)}/responses`,
        {
          method: "POST",
          data,
          header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
          requiresAuth: true,
        },
      );
    },

    createTherapeuticAssessmentAction(caseId, data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/actions`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    updateTherapeuticAssessmentAction(actionId, data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/actions/${encodeURIComponent(actionId)}`, {
        method: "PATCH",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    createTherapeuticAssessmentActionFollowup(actionId, data, idempotencyKey) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/actions/${encodeURIComponent(actionId)}/followups`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getTherapeuticAssessmentServiceLevels() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/service-levels`, { requiresAuth: true });
    },

    getTherapeuticAssessmentAdultLaunchScope() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/launch-scope`, { requiresAuth: true });
    },

    getTherapeuticAssessmentChildPolicy() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/child-safeguards`, { requiresAuth: true });
    },

    getTherapeuticAssessmentMultiPartyPolicy() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/multi-party-safeguards`, { requiresAuth: true });
    },

    getTherapeuticAssessmentMethodLibrary() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/method-library`, { requiresAuth: true });
    },

    getTherapeuticAssessmentProductionContract() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/production-contract`, { requiresAuth: true });
    },

    getTherapeuticAssessmentLaunchScreening(caseId) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/launch-screenings/latest`,
        { requiresAuth: true },
      );
    },

    submitTherapeuticAssessmentLaunchScreening(caseId, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/launch-screenings`,
        {
          method: "POST",
          data,
          header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
          requiresAuth: true,
        },
      );
    },

    getTherapeuticAssessmentStopRecoveryStatus() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/stop-recovery/status`, { requiresAuth: true });
    },

    // -------- 质量监督、异议更正与生产上线门禁 --------
    getTherapeuticAssessmentQualityRuntime() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/quality/runtime`, { requiresAuth: true });
    },

    listTherapeuticAssessmentQualityReviews(params = {}) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/quality/reviews${queryString(params)}`, {
        requiresAuth: true,
      });
    },

    claimTherapeuticAssessmentQualityReview(reviewId, expectedVersion, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/quality/reviews/${encodeURIComponent(reviewId)}/claim`,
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
        `${TA_ENDPOINTS.therapeuticAssessment}/quality/reviews/${encodeURIComponent(reviewId)}/complete`,
        {
          method: "POST",
          data,
          idempotencyKey,
          requiresAuth: true,
        },
      );
    },

    createTherapeuticAssessmentQualityIncident(caseId, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/quality-incidents`,
        {
          method: "POST",
          data,
          idempotencyKey,
          requiresAuth: true,
        },
      );
    },

    listTherapeuticAssessmentQualityIncidents(params = {}) {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/quality/incidents${queryString(params)}`, {
        requiresAuth: true,
      });
    },

    analyzeTherapeuticAssessmentQualityIncident(incidentId, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/quality/incidents/${encodeURIComponent(incidentId)}/impact-analysis`,
        {
          method: "POST",
          data,
          idempotencyKey,
          requiresAuth: true,
        },
      );
    },

    resolveTherapeuticAssessmentQualityIncident(incidentId, data, idempotencyKey) {
      return request(
        `${TA_ENDPOINTS.therapeuticAssessment}/quality/incidents/${encodeURIComponent(incidentId)}/resolve`,
        {
          method: "POST",
          data,
          idempotencyKey,
          requiresAuth: true,
        },
      );
    },

    getTherapeuticAssessmentProductionGate() {
      return request(`${TA_ENDPOINTS.therapeuticAssessment}/production-gate`, { requiresAuth: true });
    },
  };
}

module.exports = {
  TA_ENDPOINTS,
  createTaApi,
};
