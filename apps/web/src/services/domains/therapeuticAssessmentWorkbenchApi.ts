// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  TherapeuticAssessmentAdultLaunchScope,
  TherapeuticAssessmentAiAssistCandidate,
  TherapeuticAssessmentAiAssistPolicy,
  TherapeuticAssessmentAiAssistTask,
  TherapeuticAssessmentAuthorizationStatus,
  TherapeuticAssessmentCase,
  TherapeuticAssessmentChildPolicy,
  TherapeuticAssessmentEvidenceItem,
  TherapeuticAssessmentFeedbackVersion,
  TherapeuticAssessmentLaunchScreening,
  TherapeuticAssessmentLifecycleMetrics,
  TherapeuticAssessmentMethodCatalog,
  TherapeuticAssessmentMultiPartyPolicy,
  TherapeuticAssessmentProductionContract,
  TherapeuticAssessmentQueueRuntime,
  TherapeuticAssessmentResearcherDraft,
  TherapeuticAssessmentResearcherWorkbench,
  TherapeuticAssessmentResearchProtocol,
  TherapeuticAssessmentStopRecoveryStatus,
  TherapeuticAssessmentTaskCode,
  TherapeuticAssessmentWorkQueueItem,
} from "../../../../../shared/types/api";
import { createIdempotencyKey, DomainApiError, requestDomainJson } from "./httpClient";

export { createIdempotencyKey, DomainApiError };

export interface TherapeuticCasesPage {
  items: TherapeuticAssessmentCase[];
  count: number;
  total: number;
  limit: number;
  offset: number;
  boundary_notice: string;
}

export interface PublicationCandidateCountResponse {
  items: Array<{
    id: string;
    channel: string;
    status: string;
    version: number;
    updated_at: string;
  }>;
  count: number;
  total: number;
  limit: number;
  offset: number;
  production_release_approved: false;
}

export interface PublicationCandidateStatusCounts {
  published: number;
  approved: number;
  blocked: number;
}

export interface ResearcherWorkbenchQuery {
  kind?: string;
  review_status?: string;
  visibility?: string;
  page?: number;
  page_size?: number;
}

const BASE = "/api/therapeutic-assessment";

function clampInteger(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function buildQuery(
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    sp.set(key, String(value));
  });
  const text = sp.toString();
  return text ? `?${text}` : "";
}

export function formatTherapeuticError(error: unknown, fallback: string): string {
  if (error instanceof DomainApiError) {
    return error.requestId ? `${error.message}（请求编号：${error.requestId}）` : error.message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export const therapeuticAssessmentWorkbenchApi = {
  listCases(
    params: { limit?: number; offset?: number } = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticCasesPage> {
    const limit = clampInteger(params.limit, 20, 1, 200);
    const offset = clampInteger(params.offset, 0, 0, 100000);
    const query = buildQuery({ limit, offset });
    return requestDomainJson<TherapeuticCasesPage>(`${BASE}/cases${query}`, {
      signal: options.signal,
      fallbackMessage: "协作个案列表暂时无法读取。",
    });
  },

  getCase(
    caseId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentCase> {
    return requestDomainJson<TherapeuticAssessmentCase>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}`,
      {
        signal: options.signal,
        fallbackMessage: "指定的协作个案暂时无法读取。",
      },
    );
  },

  listWorkQueue(
    status = "",
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: TherapeuticAssessmentWorkQueueItem[]; count: number }> {
    const query = buildQuery({ status: status || undefined });
    return requestDomainJson<{ items: TherapeuticAssessmentWorkQueueItem[]; count: number }>(
      `${BASE}/work-queue${query}`,
      {
        signal: options.signal,
        fallbackMessage: "协作待办队列读取失败。",
      },
    );
  },

  getQueueRuntime(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentQueueRuntime> {
    return requestDomainJson<TherapeuticAssessmentQueueRuntime>(`${BASE}/work-queue/runtime`, {
      signal: options.signal,
      fallbackMessage: "队列运行状态读取失败。",
    });
  },

  getPublicationCandidateCount(
    status: "published" | "approved" | "blocked" | "",
    options: { signal?: AbortSignal } = {},
  ): Promise<PublicationCandidateCountResponse> {
    const query = buildQuery({
      channel: "therapeutic_feedback",
      status: status || undefined,
      count_only: "1",
      summary: "1",
      limit: 1,
      offset: 0,
    });
    return requestDomainJson<PublicationCandidateCountResponse>(
      `${BASE}/publication-candidates${query}`,
      {
        signal: options.signal,
        fallbackMessage: "发布候选范围计数读取失败。",
      },
    );
  },

  async getPublicationCandidateStatusCounts(
    options: { signal?: AbortSignal } = {},
  ): Promise<PublicationCandidateStatusCounts> {
    const [publishedRes, approvedRes, blockedRes] = await Promise.all([
      this.getPublicationCandidateCount("published", options),
      this.getPublicationCandidateCount("approved", options),
      this.getPublicationCandidateCount("blocked", options),
    ]);
    return {
      published: Number(publishedRes.total ?? publishedRes.count ?? 0),
      approved: Number(approvedRes.total ?? approvedRes.count ?? 0),
      blocked: Number(blockedRes.total ?? blockedRes.count ?? 0),
    };
  },

  getLifecycleMetrics(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentLifecycleMetrics> {
    return requestDomainJson<TherapeuticAssessmentLifecycleMetrics>(`${BASE}/lifecycle/metrics`, {
      signal: options.signal,
      fallbackMessage: "全周期交付指标读取失败。",
    });
  },

  getStopRecoveryStatus(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentStopRecoveryStatus> {
    return requestDomainJson<TherapeuticAssessmentStopRecoveryStatus>(
      `${BASE}/stop-recovery/status`,
      {
        signal: options.signal,
        fallbackMessage: "安全暂停保护状态读取失败。",
      },
    );
  },

  getResearcherWorkbench(
    caseId: string,
    query: ResearcherWorkbenchQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentResearcherWorkbench> {
    const qs = buildQuery({
      kind: query.kind || undefined,
      review_status: query.review_status || undefined,
      visibility: query.visibility || undefined,
      page: query.page,
      page_size: query.page_size,
    });
    return requestDomainJson<TherapeuticAssessmentResearcherWorkbench>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/researcher-workbench${qs}`,
      {
        signal: options.signal,
        fallbackMessage: "证据工作台暂时无法读取。",
      },
    );
  },

  saveResearcherDraft(
    caseId: string,
    input: {
      internal_notes: string;
      participant_visible_draft: string;
      filters: TherapeuticAssessmentResearcherDraft["filters"];
      selected_evidence_id?: string | null;
      expected_version: number;
    },
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentResearcherDraft> {
    return requestDomainJson<TherapeuticAssessmentResearcherDraft>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/researcher-workbench/draft`,
      {
        method: "PUT",
        body: input,
        idempotencyKey,
        fallbackMessage: "工作台草稿保存失败。",
      },
    );
  },

  listEvidence(
    caseId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: TherapeuticAssessmentEvidenceItem[]; count: number }> {
    return requestDomainJson<{ items: TherapeuticAssessmentEvidenceItem[]; count: number }>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/evidence`,
      {
        signal: options.signal,
        fallbackMessage: "个案证据列表读取失败。",
      },
    );
  },

  getAuthorizationStatus(
    caseId: string,
    taskCode: TherapeuticAssessmentTaskCode,
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentAuthorizationStatus> {
    const qs = buildQuery({ case_id: caseId.trim(), task_code: taskCode });
    return requestDomainJson<TherapeuticAssessmentAuthorizationStatus>(
      `${BASE}/competency/effective${qs}`,
      {
        signal: options.signal,
        fallbackMessage: "个案任务授权状态读取失败。",
      },
    );
  },

  getLaunchScreening(
    caseId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentLaunchScreening> {
    return requestDomainJson<TherapeuticAssessmentLaunchScreening>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/launch-screenings/latest`,
      {
        signal: options.signal,
        fallbackMessage: "首发筛查记录读取失败。",
      },
    );
  },

  createFeedback(
    caseId: string,
    input: {
      source: "human" | "ai_draft";
      feedback_layer?: "layer_1" | "layer_2";
      recipient_user_id?: string;
      letter_title?: string;
      observations: string[];
      evidence: string[];
      alternatives: string[];
      uncertainty: string;
      next_step: string;
      human_discussion: string[];
      participant_content: string;
    },
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentFeedbackVersion> {
    return requestDomainJson<TherapeuticAssessmentFeedbackVersion>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/feedback-versions`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "提交待复核反馈草稿失败。",
      },
    );
  },

  reviewFeedback(
    feedbackId: string,
    decision: "approved" | "changes_requested",
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentFeedbackVersion> {
    return requestDomainJson<TherapeuticAssessmentFeedbackVersion>(
      `${BASE}/feedback-versions/${encodeURIComponent(feedbackId.trim())}/review`,
      {
        method: "POST",
        body: { decision },
        idempotencyKey,
        fallbackMessage: decision === "approved" ? "复核通过提交失败。" : "退回修改提交失败。",
      },
    );
  },

  sendFeedback(
    feedbackId: string,
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentFeedbackVersion> {
    return requestDomainJson<TherapeuticAssessmentFeedbackVersion>(
      `${BASE}/feedback-versions/${encodeURIComponent(feedbackId.trim())}/send`,
      {
        method: "POST",
        idempotencyKey,
        fallbackMessage: "书面反馈发送失败。",
      },
    );
  },

  reviseFeedback(
    feedbackId: string,
    input: {
      expected_lifecycle_version: number;
      revision_reason: string;
      feedback_layer?: "layer_1" | "layer_2";
      letter_title?: string;
      participant_content?: string;
    },
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentFeedbackVersion> {
    return requestDomainJson<TherapeuticAssessmentFeedbackVersion>(
      `${BASE}/feedback-versions/${encodeURIComponent(feedbackId.trim())}/revise`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "新建修订版失败。",
      },
    );
  },

  withdrawFeedback(
    feedbackId: string,
    input: { expected_lifecycle_version: number; reason: string },
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentFeedbackVersion> {
    return requestDomainJson<TherapeuticAssessmentFeedbackVersion>(
      `${BASE}/feedback-versions/${encodeURIComponent(feedbackId.trim())}/withdraw`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "撤回反馈失败。",
      },
    );
  },

  resendFeedback(
    feedbackId: string,
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentFeedbackVersion> {
    return requestDomainJson<TherapeuticAssessmentFeedbackVersion>(
      `${BASE}/feedback-versions/${encodeURIComponent(feedbackId.trim())}/resend`,
      {
        method: "POST",
        idempotencyKey,
        fallbackMessage: "重新发送书面反馈失败。",
      },
    );
  },

  listAiAssistCandidates(
    caseId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ items: TherapeuticAssessmentAiAssistCandidate[]; count: number }> {
    return requestDomainJson<{ items: TherapeuticAssessmentAiAssistCandidate[]; count: number }>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/ai-assist/candidates`,
      {
        signal: options.signal,
        fallbackMessage: "辅助整理候选读取失败。",
      },
    );
  },

  createAiAssistCandidates(
    caseId: string,
    input: {
      task_type: TherapeuticAssessmentAiAssistTask;
      source_field: "assessment_question" | "working_question";
      expected_case_version: number;
    },
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentAiAssistCandidate> {
    return requestDomainJson<TherapeuticAssessmentAiAssistCandidate>(
      `${BASE}/cases/${encodeURIComponent(caseId.trim())}/ai-assist/candidates`,
      {
        method: "POST",
        body: input,
        idempotencyKey,
        fallbackMessage: "生成参考候选失败。",
      },
    );
  },

  decideAiAssistCandidate(
    candidateId: string,
    input: {
      decision: "accepted" | "modified" | "rejected" | "none_fit";
      selected_candidate_index?: number;
      modified_text?: string;
      expected_version: number;
    },
    idempotencyKey: string,
  ): Promise<TherapeuticAssessmentAiAssistCandidate> {
    return requestDomainJson<TherapeuticAssessmentAiAssistCandidate>(
      `${BASE}/ai-assist/candidates/${encodeURIComponent(candidateId.trim())}`,
      {
        method: "PATCH",
        body: input,
        idempotencyKey,
        fallbackMessage: "保存候选人工决定失败。",
      },
    );
  },

  getProductionContract(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentProductionContract> {
    return requestDomainJson<TherapeuticAssessmentProductionContract>(
      `${BASE}/production-contract`,
      { signal: options.signal, fallbackMessage: "协作协议配置读取失败。" },
    );
  },

  getAdultLaunchScope(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentAdultLaunchScope> {
    return requestDomainJson<TherapeuticAssessmentAdultLaunchScope>(`${BASE}/launch-scope`, {
      signal: options.signal,
      fallbackMessage: "开放范围配置读取失败。",
    });
  },

  getChildPolicy(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentChildPolicy> {
    return requestDomainJson<TherapeuticAssessmentChildPolicy>(`${BASE}/child-safeguards`, {
      signal: options.signal,
      fallbackMessage: "未成年人保护策略读取失败。",
    });
  },

  getMultiPartyPolicy(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentMultiPartyPolicy> {
    return requestDomainJson<TherapeuticAssessmentMultiPartyPolicy>(
      `${BASE}/multi-party-safeguards`,
      { signal: options.signal, fallbackMessage: "多人协作保护策略读取失败。" },
    );
  },

  getAiAssistPolicy(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentAiAssistPolicy> {
    return requestDomainJson<TherapeuticAssessmentAiAssistPolicy>(`${BASE}/ai-assist`, {
      signal: options.signal,
      fallbackMessage: "辅助整理策略读取失败。",
    });
  },

  getMethodLibrary(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentMethodCatalog> {
    return requestDomainJson<TherapeuticAssessmentMethodCatalog>(`${BASE}/method-library`, {
      signal: options.signal,
      fallbackMessage: "方法库目录读取失败。",
    });
  },

  getResearchProtocol(
    options: { signal?: AbortSignal } = {},
  ): Promise<TherapeuticAssessmentResearchProtocol> {
    return requestDomainJson<TherapeuticAssessmentResearchProtocol>(`${BASE}/research-protocol`, {
      signal: options.signal,
      fallbackMessage: "研究协议指标读取失败。",
    });
  },
};
