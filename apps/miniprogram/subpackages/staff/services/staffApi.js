// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../../services/api");
const { getAnonymousUserId } = require("../../../services/userIdentity");

const STAFF_ENDPOINTS = {
  showcaseAccess: "/api/showcase-access",
  authAccounts: "/api/auth/accounts",
  messages: "/api/messages",
  riskReview: "/api/risk-review",
  supervision: "/api/supervision",
  supervisionMine: "/api/supervision/mine",
  adminExport: "/api/admin/export",
  relationshipPilot: "/api/relationship-pilot",
  therapeuticAssessment: "/api/therapeutic-assessment",
  researchAccess: "/api/research/access",
  researchAnalysis: "/api/research/analysis",
  privacyAdminRequests: "/api/privacy/admin/requests",
  researchParticipants: "/api/research/participants",
  researchAssessmentCatalog: "/api/research/assessment-catalog",
  researchOperations: "/api/research/operations",
  researchGroupInsights: "/api/research/group-insights",
  researchQueues: "/api/research/queues",
  researchWorkItems: "/api/research/work-items",
  researchDeliveries: "/api/research/deliveries",
  contentGovernanceInventory: "/api/content-review/inventory",
  aiQaConfig: "/api/ai-qa/config",
  aiQaKnowledge: "/api/ai-qa/knowledge",
  aiQaKnowledgeRetrieve: "/api/ai-qa/knowledge/retrieve",
  aiQaSessions: "/api/ai-qa/sessions",
  offlineBenchmarks: "/api/research/benchmarks",
  researchMethodology: "/api/research/methodology",
  commerceAdminOrders: "/api/commerce/admin/orders",
  commerceOrderRefundBase: "/api/commerce/orders/:id/refund",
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
  } catch (_err) {
    // ignore malformed storage
  }
  return fallbackId || getAnonymousUserId();
}

function createStaffApi(options = {}) {
  const base = createSafeHomeApi(options);
  const request = base.request;
  const fallbackUserId = options.defaultUserId || getAnonymousUserId();

  function withUser(data = {}) {
    return { ...data, user_id: data.user_id || getCurrentUserId(fallbackUserId) };
  }

  return {
    ...base,

    getShowcaseAccess() {
      return request(STAFF_ENDPOINTS.showcaseAccess);
    },

    listAccounts(params = {}) {
      return request(`${STAFF_ENDPOINTS.authAccounts}${queryString(params)}`, { requiresAuth: true });
    },

    changeAccountRole(userId, role) {
      return request(`${STAFF_ENDPOINTS.authAccounts}/${encodeURIComponent(userId)}/role`, {
        method: "POST",
        data: { role },
        requiresAuth: true,
      });
    },

    sendResearcherMessage(data) {
      const payload = { ...data };
      const idempotencyKey = payload.idempotency_key || "";
      delete payload.idempotency_key;
      return request(STAFF_ENDPOINTS.messages, {
        method: "POST",
        data: payload,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    createResearchDelivery(data, idempotencyKey) {
      return request(STAFF_ENDPOINTS.researchDeliveries, {
        method: "POST",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    saveResearchDelivery(id, data, idempotencyKey) {
      return request(`${STAFF_ENDPOINTS.researchDeliveries}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        data,
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    runResearchDeliveryAction(id, action, expectedVersion, idempotencyKey, extra = {}) {
      return request(`${STAFF_ENDPOINTS.researchDeliveries}/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {
        method: "POST",
        data: { expected_version: expectedVersion, ...extra },
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    updateRiskReview(id, data) {
      return request(`${STAFF_ENDPOINTS.riskReview}/${encodeURIComponent(id)}/review`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    exportResearchCsv(params = {}) {
      return request(`${STAFF_ENDPOINTS.adminExport}${queryString(params)}`, { requiresAuth: true, rawText: true });
    },

    createSupervision(data) {
      const idempotencyKey = data.client_submission_id || "";
      return request(STAFF_ENDPOINTS.supervision, {
        method: "POST",
        data: withUser(data),
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    listOwnSupervisionRequests(params = {}) {
      return request(`${STAFF_ENDPOINTS.supervisionMine}${queryString(params)}`, { requiresAuth: true });
    },

    withdrawSupervisionRequest(requestId) {
      return request(`${STAFF_ENDPOINTS.supervision}/${encodeURIComponent(requestId)}/withdraw`, {
        method: "POST",
        data: {},
        requiresAuth: true,
      });
    },

    getSupervisionForReviewer(requestId) {
      return request(`${STAFF_ENDPOINTS.supervision}/${encodeURIComponent(requestId)}/reviewer`, { requiresAuth: true });
    },

    actOnSupervision(requestId, action, data = {}) {
      return request(`${STAFF_ENDPOINTS.supervision}/${encodeURIComponent(requestId)}/${action}`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    listPrivacyRequestsForReview(params = {}) {
      return request(`${STAFF_ENDPOINTS.privacyAdminRequests}${queryString(params)}`, { requiresAuth: true });
    },

    getPrivacyRequestForReview(requestId) {
      return request(`${STAFF_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}`, { requiresAuth: true });
    },

    transitionPrivacyRequest(requestId, data, idempotencyKey) {
      return request(`${STAFF_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/transition`, {
        method: "POST",
        data,
        idempotencyKey,
        requiresAuth: true,
      });
    },

    previewPrivacyRequest(requestId) {
      return request(`${STAFF_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/preview`, { requiresAuth: true });
    },

    approvePrivacyRequest(requestId, data, idempotencyKey) {
      return request(`${STAFF_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/approvals`, {
        method: "POST",
        data,
        idempotencyKey,
        requiresAuth: true,
      });
    },

    executePrivacyRequest(requestId, data, idempotencyKey) {
      return request(`${STAFF_ENDPOINTS.privacyAdminRequests}/${encodeURIComponent(requestId)}/execute`, {
        method: "POST",
        data,
        idempotencyKey,
        requiresAuth: true,
      });
    },

    getResearchQueue(params = {}) {
      return request(`${STAFF_ENDPOINTS.researchQueues}${queryString(params)}`, { requiresAuth: true });
    },

    getResearchWorkItem(id) {
      return request(`${STAFF_ENDPOINTS.researchWorkItems}/${encodeURIComponent(id)}`, { requiresAuth: true });
    },

    actOnResearchWorkItem(id, data) {
      const idempotencyKey = data.idempotency_key || "";
      return request(`${STAFF_ENDPOINTS.researchWorkItems}/${encodeURIComponent(id)}/actions`, {
        method: "POST",
        data,
        header: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
        requiresAuth: true,
      });
    },

    getRelationshipEnrollment(id) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(id)}`, { requiresAuth: true });
    },

    createRelationshipReport(enrollmentId) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/report`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    confirmRelationshipReport(id) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}/confirm`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    sendRelationshipReport(id) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/reports/${encodeURIComponent(id)}/send`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    getRelationshipResearchDashboard() {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/researcher/dashboard`, { requiresAuth: true });
    },

    claimResearchEnrollment(enrollmentId, idempotencyKey) {
      return request(`${STAFF_ENDPOINTS.researchAccess}/enrollments/${encodeURIComponent(enrollmentId)}/claim`, {
        method: "POST",
        header: { "Idempotency-Key": idempotencyKey },
        requiresAuth: true,
      });
    },

    createRelationshipResearchNote(enrollmentId, data) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/notes`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    createRelationshipNarrative(enrollmentId, data = {}) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/enrollments/${encodeURIComponent(enrollmentId)}/narrative`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    confirmRelationshipNarrative(id) {
      return request(`${STAFF_ENDPOINTS.relationshipPilot}/narratives/${encodeURIComponent(id)}/confirm`, {
        method: "POST",
        requiresAuth: true,
      });
    },

    getResearchCapabilities() {
      return request(`${STAFF_ENDPOINTS.researchAccess}/capabilities`, { requiresAuth: true });
    },

    getResearchAnalysisJobs(params = {}) {
      return request(`${STAFF_ENDPOINTS.researchAnalysis}/jobs${queryString(params)}`, { requiresAuth: true });
    },

    getResearchAnalysisCatalog() {
      return request(`${STAFF_ENDPOINTS.researchAnalysis}/catalog`, { requiresAuth: true });
    },

    getResearchOperations() {
      return request(STAFF_ENDPOINTS.researchOperations, { requiresAuth: true });
    },

    getResearchGroupInsights(windowDays) {
      return request(`${STAFF_ENDPOINTS.researchGroupInsights}${queryString({ window_days: windowDays })}`, { requiresAuth: true });
    },

    getResearchParticipants(params = {}) {
      return request(`${STAFF_ENDPOINTS.researchParticipants}${queryString(params)}`, { requiresAuth: true });
    },

    getResearchParticipant(userId) {
      return request(`${STAFF_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}`, { requiresAuth: true });
    },

    getResearchParticipantModule(userId, moduleKey, params = {}) {
      return request(
        `${STAFF_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/modules/${encodeURIComponent(moduleKey)}${queryString(params)}`,
        { requiresAuth: true },
      );
    },

    getResearchAssessmentCatalog() {
      return request(STAFF_ENDPOINTS.researchAssessmentCatalog, { requiresAuth: true });
    },

    getResearchParticipantAssessment(userId, resultId) {
      return request(
        `${STAFF_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/assessments/${encodeURIComponent(resultId)}`,
        { requiresAuth: true },
      );
    },

    listResearchAssessmentInvitations(userId) {
      return request(`${STAFF_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/assessment-invitations`, { requiresAuth: true });
    },

    sendResearchAssessmentInvitation(userId, worksheetId) {
      return request(`${STAFF_ENDPOINTS.researchParticipants}/${encodeURIComponent(userId)}/assessment-invitations`, {
        method: "POST",
        data: { worksheet_id: worksheetId },
        requiresAuth: true,
      });
    },

    listTherapeuticAssessmentCases() {
      return request(`${STAFF_ENDPOINTS.therapeuticAssessment}/cases`, { requiresAuth: true });
    },

    getTherapeuticAssessmentAuthorizationStatus(caseId, taskCode) {
      return request(
        `${STAFF_ENDPOINTS.therapeuticAssessment}/competency/effective${queryString({
          case_id: caseId,
          task_code: taskCode,
        })}`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentQueueRuntime() {
      return request(`${STAFF_ENDPOINTS.therapeuticAssessment}/work-queue/runtime`, { requiresAuth: true });
    },

    listTherapeuticAssessmentDutyShifts(userId = "") {
      return request(
        `${STAFF_ENDPOINTS.therapeuticAssessment}/duty-shifts${userId ? `?user_id=${encodeURIComponent(userId)}` : ""}`,
        { requiresAuth: true },
      );
    },

    listPublicationCandidates(status = "", channel = "") {
      return request(
        `${STAFF_ENDPOINTS.therapeuticAssessment}/publication-candidates${queryString({ status, channel })}`,
        { requiresAuth: true },
      );
    },

    getTherapeuticAssessmentLifecycleMetrics() {
      return request(`${STAFF_ENDPOINTS.therapeuticAssessment}/lifecycle/metrics`, { requiresAuth: true });
    },

    getTherapeuticAssessmentResearcherWorkbench(caseId, params = {}) {
      return request(
        `${STAFF_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/researcher-workbench${queryString(params)}`,
        { requiresAuth: true },
      );
    },

    saveTherapeuticAssessmentResearcherDraft(caseId, data, idempotencyKey) {
      return request(
        `${STAFF_ENDPOINTS.therapeuticAssessment}/cases/${encodeURIComponent(caseId)}/researcher-workbench/draft`,
        {
          method: "PUT",
          data,
          header: { "Idempotency-Key": idempotencyKey },
          requiresAuth: true,
        },
      );
    },

    getAiQaConfig() {
      return request(STAFF_ENDPOINTS.aiQaConfig);
    },

    createAiQaSession(data) {
      return request(STAFF_ENDPOINTS.aiQaSessions, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    sendAiQaMessage(sessionId, data) {
      return request(`${STAFF_ENDPOINTS.aiQaSessions}/${encodeURIComponent(sessionId)}/messages`, {
        method: "POST",
        data,
        requiresAuth: true,
      });
    },

    getAiKnowledgeInventory() {
      return request(STAFF_ENDPOINTS.aiQaKnowledge, { requiresAuth: true });
    },

    retrieveAiKnowledge(query, method = "hybrid") {
      return request(`${STAFF_ENDPOINTS.aiQaKnowledgeRetrieve}${queryString({
        query,
        method,
        audience: "researcher",
      })}`, { requiresAuth: true });
    },

    listOfflineModelVersions() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/model-versions`, { requiresAuth: true });
    },

    listOfflineModelShadowRuns() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/shadow-runs`, { requiresAuth: true });
    },

    listOfflineModelReviewQueue() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/shadow-review-queue`, { requiresAuth: true });
    },

    getOfflineModelMonitoring() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/monitoring`, { requiresAuth: true });
    },

    getOfflineModelReleaseGate() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/release-gate`, { requiresAuth: true });
    },

    listOfflineBenchmarkRuns() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/runs`, { requiresAuth: true });
    },

    getGroupNetworkAnalysisPolicy() {
      return request(`${STAFF_ENDPOINTS.offlineBenchmarks}/network-policy`, { requiresAuth: true });
    },

    getContentInventory() {
      return request(STAFF_ENDPOINTS.contentGovernanceInventory, { requiresAuth: true });
    },

    getResearchMethodologyConfig() {
      return request(`${STAFF_ENDPOINTS.researchMethodology}/config`, { requiresAuth: true });
    },

    listResearchMethodologyVersions() {
      return request(`${STAFF_ENDPOINTS.researchMethodology}/versions`, { requiresAuth: true });
    },

    syncResearchMethodologyVersion() {
      return request(`${STAFF_ENDPOINTS.researchMethodology}/versions/sync`, {
        method: "POST",
        data: {},
        requiresAuth: true,
      });
    },

    runResearchMethodologyChecks(versionId) {
      return request(`${STAFF_ENDPOINTS.researchMethodology}/checks/run`, {
        method: "POST",
        data: { version_id: versionId },
        requiresAuth: true,
      });
    },

    listAdminOrders(params = {}) {
      return request(`${STAFF_ENDPOINTS.commerceAdminOrders}${queryString(params)}`, { requiresAuth: true });
    },

    refundCommerceOrder(orderId, reason = "") {
      return request(endpointWithId(STAFF_ENDPOINTS.commerceOrderRefundBase, orderId), {
        method: "POST",
        data: { reason: String(reason || "") },
        requiresAuth: true,
      });
    },
  };
}

module.exports = {
  STAFF_ENDPOINTS,
  createStaffApi,
};
