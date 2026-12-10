// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 支持性测评中心 Web 领域客户端：对齐小程序全部 33 份分类量表、在线填写、维度解读、结果回看与 17 支 SA-* 科普动画导览。
import { buildApiUrl, requestDomainJson } from "./httpClient";

export interface ScaleExplainerPreTestGuide {
  measures?: string;
  does_not_measure?: string;
  how_to_use?: string;
}

export interface ScaleExplainerVideoTrack {
  url?: string;
  playable?: boolean;
  duration_sec?: number;
  orientation?: string;
}

export interface ScaleExplainerItem {
  id: string;
  title: string;
  display_title?: string;
  scale_code?: string;
  scale_name?: string;
  kind?: string;
  course_id?: string;
  duration_sec?: number;
  has_playable_video?: boolean;
  status?: string;
  worksheet_ids?: string[];
  related_cards?: string[];
  recommended_training_cards?: string[];
  pre_test_guide?: ScaleExplainerPreTestGuide;
  video_urls?: {
    landscape?: string;
    portrait?: string;
  };
  videos?: {
    landscape_16x9?: ScaleExplainerVideoTrack;
    portrait_9x16?: ScaleExplainerVideoTrack;
  };
}

export interface ScaleExplainersResponse {
  version?: string;
  count?: number;
  boundary_notice?: string;
  explainers: ScaleExplainerItem[];
}

export interface AssessmentSummaryItem {
  id: string;
  display_title?: string | null;
  source_title?: string | null;
  category?: string | null;
  audience?: string | null;
  audience_class?: "parent" | "adult" | "student" | string | null;
  reflex_node?: string | null;
  search_keywords?: string[];
  sensitive_category?: string | null;
  instructions?: string | null;
  boundary_notice?: string | null;
  result_disclaimer?: string | null;
  question_count: number;
  is_reference?: boolean;
}

export interface AssessmentListResponse {
  version?: string;
  boundary_notice?: string;
  items: AssessmentSummaryItem[];
  groups: Array<{
    key: string;
    count: number;
    nodes: Array<{ key: string; count: number }>;
  }>;
}

export interface AssessmentQuestionOption {
  label: string;
  value: string;
  score?: number;
}

export interface AssessmentQuestion {
  id: string;
  prompt: string;
  type?: "scale" | "text" | "textarea" | string;
  required?: boolean;
  dimension?: string;
  max_length?: number;
  options?: AssessmentQuestionOption[];
}

export interface AssessmentWorksheetDetail extends AssessmentSummaryItem {
  questions: AssessmentQuestion[];
  dimensions?: Array<{ key?: string; id?: string; label?: string; name?: string }>;
  scoring_notes?: string;
  recommended_card_ids?: string[];
}

export interface AssessmentDimensionScore {
  dimension?: string;
  key?: string;
  label?: string;
  name?: string;
  score?: number;
  mean?: number;
  average?: number;
  sum?: number;
  min?: number;
  max?: number;
  item_count?: number;
  band?: string;
  band_label?: string;
  summary?: string;
}

export interface AssessmentDimensionGuide {
  dimension?: string;
  key?: string;
  label?: string;
  band?: string;
  band_label?: string;
  meaning?: string;
  explanation?: string;
  suggestion?: string;
  next_step?: string;
}

export interface AssessmentResultDetail {
  id: string;
  worksheet_id: string;
  worksheet_title?: string;
  created_at?: string;
  total_score?: number | null;
  result_summary?: string | null;
  boundary_notice?: string | null;
  result_disclaimer?: string | null;
  score_reporting_notice?: string | null;
  scores?: {
    total?: number | null;
    dimensions?: AssessmentDimensionScore[];
    risk?: {
      risk_level?: string;
      safety_route?: string;
      requires_review?: boolean;
      participant_message?: string;
      allow_recommended_training_cards?: boolean;
    };
  };
  dimension_guides?:
    | AssessmentDimensionGuide[]
    | { items?: AssessmentDimensionGuide[]; boundary?: string }
    | Record<string, AssessmentDimensionGuide>;
  recommended_card_ids?: string[];
  risk?: {
    risk_level?: string;
    safety_route?: string;
    requires_review?: boolean;
    participant_message?: string;
    allow_recommended_training_cards?: boolean;
  } | null;
  risk_level?: string;
}

export interface AssessmentResultListResponse {
  items: AssessmentResultDetail[];
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
}

export async function listAssessmentWorksheets(params?: {
  audience_class?: string;
  q?: string;
}): Promise<AssessmentListResponse> {
  const qs = new URLSearchParams();
  if (params?.audience_class) qs.set("audience_class", params.audience_class);
  if (params?.q) qs.set("q", params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestDomainJson<AssessmentListResponse>(`/api/assessments${suffix}`);
}

export async function getAssessmentWorksheet(
  worksheetId: string,
): Promise<AssessmentWorksheetDetail> {
  return requestDomainJson<AssessmentWorksheetDetail>(
    `/api/assessments/${encodeURIComponent(worksheetId)}`,
  );
}

export async function submitAssessmentWorksheet(payload: {
  worksheet_id: string;
  answers: Array<{ question_id: string; value: string }>;
  client_submission_id: string;
}): Promise<AssessmentResultDetail> {
  return requestDomainJson<AssessmentResultDetail>("/api/assessment-results", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "Idempotency-Key": payload.client_submission_id,
    },
  });
}

export async function listMyAssessmentResults(
  limit = 12,
): Promise<AssessmentResultListResponse> {
  return requestDomainJson<AssessmentResultListResponse>(
    `/api/assessment-results?limit=${encodeURIComponent(String(limit))}`,
  );
}

export async function getMyAssessmentResult(
  resultId: string,
): Promise<AssessmentResultDetail> {
  return requestDomainJson<AssessmentResultDetail>(
    `/api/assessment-results/${encodeURIComponent(resultId)}`,
  );
}

export async function listScaleExplainers(
  worksheetId?: string,
): Promise<ScaleExplainersResponse> {
  const qs = worksheetId ? `?worksheet_id=${encodeURIComponent(worksheetId)}` : "";
  return requestDomainJson<ScaleExplainersResponse>(`/api/content-map/scale-explainers${qs}`, {
    fallbackOn404: { explainers: [] },
    fallbackMessage: "量表科普导览暂时未能读取。",
  });
}

export function resolveScaleExplainerPlayUrl(explainer?: ScaleExplainerItem | null): string {
  if (!explainer) return "";
  const raw =
    explainer.videos?.landscape_16x9?.url ||
    explainer.video_urls?.landscape ||
    "";
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return buildApiUrl(raw);
}
