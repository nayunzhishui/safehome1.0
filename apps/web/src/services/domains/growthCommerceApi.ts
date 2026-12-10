// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import { createIdempotencyKey, DomainApiError, requestDomainJson } from "./httpClient";

export type ProgressRangeKey = "7d" | "14d" | "30d";

export interface AssessmentDimensionTrend {
  key: string;
  label: string;
  latest_score: number;
  previous_score: number;
  score_delta: number;
}

export interface RepeatedWorksheetSummary {
  worksheet_id: string;
  title: string;
  count: number;
  latest_score: number | null;
  previous_score: number | null;
  score_delta: number | null;
  comparable: boolean;
  comparison_notice: string;
  dimension_trends: AssessmentDimensionTrend[];
}

export interface ProgressSummaryResponse {
  user_id: string;
  range: ProgressRangeKey | string;
  days: number;
  start_date: string;
  end_date: string;
  stability_status: "insufficient" | "low_confidence" | "fluctuating" | "stable" | "converging" | string;
  summary_text: string;
  assessment: {
    count: number;
    latest: {
      id: string;
      title: string;
      created_at: string;
    } | null;
    repeated_worksheets: RepeatedWorksheetSummary[];
  };
  thermometer: {
    count: number;
    avg: number | null;
    min: number | null;
    max: number | null;
    range: number | null;
    stddev: number | null;
    cv: number | null;
    trend_text: string;
  };
  checkins: {
    count: number;
    completed_count: number;
    top_cards: [string, number][];
    average_emotion_delta: number | null;
    helpfulness_counts: [string, number][];
    skip_reasons: string[];
    effectiveness_text: string;
  };
  diaries: {
    count: number;
    frequent_scenes: [string, number][];
    frequent_emotions: [string, number][];
  };
  next_action: string;
  boundary_notice: string;
}

export interface PersonalBaselineAvailable {
  available: true;
  window_days: number;
  record_count: number;
  median: number;
  q1: number;
  q3: number;
}

export interface PersonalBaselineUnavailable {
  available: false;
  need_days: number;
  need_records: number;
}

export type PersonalBaselineResponse = PersonalBaselineAvailable | PersonalBaselineUnavailable;

export interface PeerSceneCountItem {
  scene: string;
  n: number;
}

export interface PeerSceneCountsResponse {
  week_start: string;
  min_n: number;
  items: PeerSceneCountItem[];
}

export interface PerCardEffectivenessItem {
  card_id: string;
  sample_count: number;
  thermometer_pair_count: number;
  average_intensity_delta: number;
  helpful_rate: number;
  sample_note: string;
}

export interface TrainingEffectivenessResponse {
  user_id: string;
  range: ProgressRangeKey | string;
  days: number;
  start_date: string;
  end_date: string;
  training_effectiveness: ProgressSummaryResponse["checkins"];
  per_card_effectiveness: PerCardEffectivenessItem[];
  checkins: ProgressSummaryResponse["checkins"];
  next_action: string;
  boundary_notice: string;
}

export interface WeeklyPracticePair {
  card_id: string;
  title: string;
  before: number;
  after: number;
  created_at: string;
}

export interface WeeklyTopIntensityMoment {
  scene: string;
  intensity: number;
  event_time: string;
}

export interface WeeklyReportResponse {
  id?: string;
  user_id: string;
  week_start: string;
  week_end: string;
  frequent_scenes: [string, number][];
  frequent_emotions: [string, number][];
  common_patterns: [string, number][];
  completed_cards: string[];
  practice_pairs: WeeklyPracticePair[];
  top_intensity_moments: WeeklyTopIntensityMoment[];
  profile_trend: {
    profile_count: number;
    latest_round: number;
    profile_names: [string, number][];
    requires_review_count: number;
    high_risk_count: number;
  };
  assessment_trend: {
    assessment_count: number;
    worksheet_names: [string, number][];
    dimension_names: [string, number][];
  };
  assessment_summary: {
    count: number;
    worksheet_names: [string, number][];
    dimension_summaries: Array<{
      key: string;
      label: string;
      worksheet_id: string;
      worksheet_title: string;
      count: number;
      latest_score: number;
      previous_score: number | null;
      score_delta: number | null;
      direction: string;
    }>;
    profile_position_count: number;
    requires_review_count: number;
    recommended_card_ids: string[];
  };
  thermometer_summary: {
    count: number;
    avg_intensity: number | null;
    min_intensity: number | null;
    max_intensity: number | null;
    avg_valence: number | null;
    avg_arousal: number | null;
    avg_control: number | null;
    first_half_median: number | null;
    second_half_median: number | null;
    intensity_trend: string;
    trend_text: string;
  };
  training_effectiveness_summary: {
    checkins: ProgressSummaryResponse["checkins"];
    per_card_effectiveness: PerCardEffectivenessItem[];
    next_action?: string;
  };
  therapeutic_action_summary?: {
    record_count: number;
    completed_count: number;
    items: Array<{
      id: string;
      action_text: string;
      purpose_text?: string;
      status: string;
      training_card_id?: string | null;
      planned_date?: string | null;
      created_at: string;
    }>;
    interpretation_boundary?: string;
  };
  next_week_suggestion: string;
  next_week_support?: {
    label: string;
    url: string;
  } | null;
}

export interface DeepReportPreview {
  eligible: boolean;
  record_count: number;
  threshold: number;
  initial_threshold?: number;
  deepened_threshold?: number;
  unlock_stage?: "locked" | "initial_preview" | "deepened" | string;
  sections_available: string[];
  section_labels?: Record<string, string>;
  entitled: boolean;
  commerce_enabled: boolean;
  commerce_suppression?: {
    suppressed?: boolean;
    scope?: string;
    until_iso?: string | null;
  };
  show_support_first: boolean;
}

export interface DeepReportSceneTimeCell {
  scene: string;
  slot: string;
  count: number;
  median_intensity: number;
}

export interface DeepReportSceneWordItem {
  scene: string;
  top_emotions: string[];
  median_intensity: number | null;
}

export interface DeepReportSceneCardItem {
  scene: string;
  card_id: string;
  title: string;
  count: number;
  median_drop: number;
}

export interface DeepReportWorksheetCompare {
  available: boolean;
  reason?: string;
  worksheet_id?: string;
  worksheet_title?: string;
  earliest_score?: number;
  latest_score?: number;
  score_delta?: number;
  earliest_at?: string;
  latest_at?: string;
  days_apart?: number;
}

export interface DeepReportVsPrevious {
  available: boolean;
  reason?: string;
  median_change?: number;
  record_change?: number;
  label?: string;
}

export interface DeepReportSnapshot {
  report_version: string;
  window: {
    start: string;
    end: string;
    tz: string;
  };
  eligibility: {
    records: number;
    threshold: number;
    initial_threshold?: number;
    deepened_threshold?: number;
    unlock_stage?: string;
  };
  safety: {
    show_support_first: boolean;
  };
  sections: {
    support?: {
      available: boolean;
      message: string;
      url?: string;
    };
    scene_time?: {
      available: boolean;
      reason?: string;
      cells?: DeepReportSceneTimeCell[];
    };
    scene_words?: {
      available: boolean;
      reason?: string;
      items?: DeepReportSceneWordItem[];
    };
    scene_cards?: {
      available: boolean;
      items?: DeepReportSceneCardItem[];
    };
    worksheet_compare?: DeepReportWorksheetCompare;
    vs_previous?: DeepReportVsPrevious;
    own_words?: {
      available: boolean;
      by_scene?: Record<string, string[]>;
    };
  };
  plan_seed?: {
    card_ids: string[];
  };
}

export interface DeepReportPreviewResult {
  enabled: boolean;
  preview: DeepReportPreview | null;
}

export interface DeepReportFetchResult {
  enabled: boolean;
  entitlementRequired: boolean;
  report: DeepReportSnapshot | null;
  message?: string;
}

export type TrainingPlanPhase = "start" | "practice" | "consolidate";
export type TrainingPlanCadence = "daily" | "every_other_day" | "three_per_week" | "weekly";
export type TrainingPlanStatus = "active" | "paused" | "completed";

export interface TrainingPlanAssignment {
  id?: string;
  user_id?: string;
  phase: TrainingPlanPhase;
  cadence: TrainingPlanCadence;
  status: TrainingPlanStatus;
  start_date: string;
  goal_text: string;
  agreement_status?: string;
  boundary_notice?: string;
  cadence_label?: string;
  is_due_today?: boolean;
  next_practice_date?: string | null;
  due_reason?: string;
  updated_at?: string;
  risk_level?: string;
  safe_response?: {
    title?: string;
    message?: string;
    support_message?: string;
  };
}

export interface TrainingPlanCompactCard {
  id: string;
  title: string;
  type?: string | null;
  duration_minutes?: number | null;
  mechanism_code?: string | null;
  safety_level?: string | null;
  recently_completed?: boolean;
}

export interface TrainingPlanItem {
  source_type: string;
  source_result_id?: string;
  source_worksheet_id?: string;
  source_worksheet_title?: string;
  source_dimension?: string | null;
  source_profile_name?: string | null;
  card_ids: string[];
  cards: TrainingPlanCompactCard[];
  reason: string;
  recommendation_reason?: string;
  next_step?: string;
  evidence_summary?: string;
  boundary_notice?: string;
  has_fresh_card?: boolean;
  repeat_note?: string | null;
}

export interface TrainingPlanResponse {
  user_id: string;
  has_assessment: boolean;
  has_recent_checkin: boolean;
  last_completed_card_ids: string[];
  completed_card_ids: string[];
  recently_completed_card_ids: string[];
  assignment: TrainingPlanAssignment | null;
  latest_result: {
    id: string;
    worksheet_id: string;
    worksheet_title?: string;
    total_score?: number | null;
    created_at: string;
  } | null;
  plan_items: TrainingPlanItem[];
  today_plan_items: TrainingPlanItem[];
  empty_state?: {
    title: string;
    description: string;
    url?: string;
  } | null;
  boundary_notice: string;
}

export interface TrainingPlanAssignmentInput {
  phase: TrainingPlanPhase;
  cadence: TrainingPlanCadence;
  status: TrainingPlanStatus;
  start_date: string;
  goal_text: string;
}

export interface CommerceSkuEntitlementSpec {
  type: "deep_report" | "four_week_plan" | "full_courses" | string;
  valid_days: number | null;
}

export interface CommerceSku {
  id: string;
  name: string;
  price_fen: number | null;
  on_sale?: boolean;
  platforms?: string[];
  entitlements: CommerceSkuEntitlementSpec[];
  suggested_price_range_fen?: number[];
}

export interface CommerceSkusResponse {
  enabled: boolean;
  items: CommerceSku[];
}

export interface UserEntitlement {
  id: string;
  user_id: string;
  entitlement_type: "deep_report" | "four_week_plan" | "full_courses" | string;
  source_order_id: string;
  starts_at?: string | null;
  ends_at?: string | null;
  status: "active" | "revoked" | "expired" | string;
  created_at: string;
  updated_at: string;
}

export interface UserEntitlementsResponse {
  enabled: boolean;
  items: UserEntitlement[];
}

export interface CreateCommerceOrderResponse {
  order_id: string;
  status: string;
  payment: {
    provider: "mock" | "wechat_virtual" | string;
    order_id?: string;
    out_trade_no?: string;
  };
}

export interface MockPayOrderResponse {
  order: {
    id: string;
    status: string;
    sku_id: string;
    amount_fen: number;
    out_trade_no: string;
  };
  entitlements: UserEntitlement[];
  duplicate: boolean;
}

export async function getProgressSummary(
  range: ProgressRangeKey = "7d",
): Promise<ProgressSummaryResponse> {
  return requestDomainJson<ProgressSummaryResponse>(
    `/api/progress-summary?range=${encodeURIComponent(range)}`,
    {
      fallbackMessage: "阶段变化概览暂时无法读取。",
    },
  );
}

export async function getPersonalBaseline(): Promise<PersonalBaselineResponse> {
  return requestDomainJson<PersonalBaselineResponse>("/api/insights/baseline", {
    fallbackMessage: "个人情绪基线暂时无法读取。",
  });
}

export async function getPeerSceneCounts(week?: string): Promise<PeerSceneCountsResponse> {
  const query = week ? `?week=${encodeURIComponent(week)}` : "";
  return requestDomainJson<PeerSceneCountsResponse>(`/api/insights/peer-scene-counts${query}`, {
    fallbackMessage: "同行家长场景计数暂时无法读取。",
    fallbackOn404: { week_start: week || "", min_n: 10, items: [] },
  });
}

export async function getTrainingEffectiveness(
  range: ProgressRangeKey = "30d",
): Promise<TrainingEffectivenessResponse> {
  return requestDomainJson<TrainingEffectivenessResponse>(
    `/api/training-effectiveness?range=${encodeURIComponent(range)}`,
    {
      fallbackMessage: "训练卡练习变化统计暂时无法读取。",
    },
  );
}

export async function getWeeklyReport(weekStart?: string): Promise<WeeklyReportResponse> {
  const query = weekStart ? `?week_start=${encodeURIComponent(weekStart)}` : "";
  return requestDomainJson<WeeklyReportResponse>(`/api/weekly-report${query}`, {
    fallbackMessage: "本周复盘暂时无法读取。",
  });
}

export async function getDeepReportPreview(): Promise<DeepReportPreviewResult> {
  try {
    const preview = await requestDomainJson<DeepReportPreview>("/api/deep-report/preview", {
      fallbackMessage: "近 30 天深度报告状态暂时无法读取。",
    });
    return { enabled: true, preview };
  } catch (error) {
    if (error instanceof DomainApiError && error.status === 404) {
      return { enabled: false, preview: null };
    }
    throw error;
  }
}

export async function getLatestDeepReport(): Promise<DeepReportFetchResult> {
  try {
    const report = await requestDomainJson<DeepReportSnapshot | null>("/api/deep-report/latest", {
      fallbackMessage: "深度报告快照暂时无法读取。",
    });
    return { enabled: true, entitlementRequired: false, report };
  } catch (error) {
    if (error instanceof DomainApiError) {
      if (error.status === 404) {
        return { enabled: false, entitlementRequired: false, report: null, message: "当前环境暂未开启深度报告服务。" };
      }
      if (error.status === 403 && error.code === "entitlement_required") {
        return {
          enabled: true,
          entitlementRequired: true,
          report: null,
          message: error.message || "需要有效的深度报告权益才能回看。",
        };
      }
    }
    throw error;
  }
}

export async function generateDeepReport(): Promise<DeepReportFetchResult> {
  try {
    const report = await requestDomainJson<DeepReportSnapshot>("/api/deep-report", {
      method: "POST",
      idempotencyKey: createIdempotencyKey("deep-report"),
      fallbackMessage: "生成近 30 天深度报告失败，请稍后重试。",
    });
    return { enabled: true, entitlementRequired: false, report };
  } catch (error) {
    if (error instanceof DomainApiError) {
      if (error.status === 404) {
        return { enabled: false, entitlementRequired: false, report: null, message: "当前环境暂未开启深度报告服务。" };
      }
      if (error.status === 403 && error.code === "entitlement_required") {
        return {
          enabled: true,
          entitlementRequired: true,
          report: null,
          message: error.message || "需要先获得深度报告权益。",
        };
      }
    }
    throw error;
  }
}

export async function getTrainingPlan(): Promise<TrainingPlanResponse> {
  return requestDomainJson<TrainingPlanResponse>("/api/training-plan", {
    fallbackMessage: "4 周陪伴方案暂时无法读取。",
  });
}

export async function saveTrainingPlanAssignment(
  body: TrainingPlanAssignmentInput,
): Promise<TrainingPlanAssignment> {
  return requestDomainJson<TrainingPlanAssignment>("/api/training-plan/assignment", {
    method: "POST",
    body,
    idempotencyKey: createIdempotencyKey("plan-assignment"),
    fallbackMessage: "保存练习节奏失败，请稍后重试。",
  });
}

export async function getCommerceSkus(): Promise<CommerceSkusResponse> {
  return requestDomainJson<CommerceSkusResponse>("/api/commerce/skus", {
    fallbackMessage: "方案与权益清单暂时无法读取。",
    fallbackOn404: { enabled: false, items: [] },
  });
}

export async function getMyEntitlements(): Promise<UserEntitlementsResponse> {
  try {
    const data = await requestDomainJson<{ items: UserEntitlement[] }>("/api/commerce/entitlements/me", {
      fallbackMessage: "权益状态暂时无法读取。",
    });
    return {
      enabled: true,
      items: Array.isArray(data?.items) ? data.items : [],
    };
  } catch (error) {
    if (error instanceof DomainApiError && error.status === 404) {
      return { enabled: false, items: [] };
    }
    throw error;
  }
}

export async function createCommerceOrder(
  skuId: string,
  platform = "pc",
): Promise<CreateCommerceOrderResponse> {
  return requestDomainJson<CreateCommerceOrderResponse>("/api/commerce/orders", {
    method: "POST",
    body: { sku_id: skuId, platform },
    idempotencyKey: createIdempotencyKey("commerce-order"),
    fallbackMessage: "创建权益订单失败，请稍后重试。",
  });
}

export async function mockPayOrder(orderId: string): Promise<MockPayOrderResponse> {
  return requestDomainJson<MockPayOrderResponse>("/api/commerce/mock/pay", {
    method: "POST",
    body: { order_id: orderId },
    idempotencyKey: createIdempotencyKey("commerce-mock-pay"),
    fallbackMessage: "测试态模拟解锁失败，请确认当前处于非生产环境。",
  });
}

export interface SupportiveReviewTopic {
  id: string;
  title: string;
  hint: string;
  worksheet_ids: string[];
  examples: string[];
}

export interface SupportiveReviewGuide {
  version: string;
  display_name: string;
  service_level: string;
  boundary: {
    summary?: string;
    not_for?: string[];
    privacy?: string;
    followup_reminder?: string;
  };
  question_guide: {
    starters?: string[];
    tips?: string[];
    rewrites?: Array<{ from: string; to: string }>;
  };
  topics: SupportiveReviewTopic[];
  check_options: Array<{ value: string; label: string }>;
  followup_days?: number;
}

export interface SupportiveReviewSummary {
  id: string;
  version: number;
  question: string;
  topic_id: string;
  topic_title: string;
  next_step: string;
  status: "in_progress" | "followup_due" | "completed" | string;
  followup_due_on: string;
  risk_level: string;
  created_on: string;
  updated_on: string;
}

export interface SupportiveReviewLetterItem {
  id: string;
  kind: "quote" | "clue" | "fact" | "prompt" | "note" | string;
  label?: string;
  text: string;
  checkable?: boolean;
}

export interface SupportiveReviewLetterSection {
  id: string;
  level?: number;
  collapsed?: boolean;
  title?: string;
  intro?: string;
  items: SupportiveReviewLetterItem[];
}

export interface SupportiveReviewDetail extends SupportiveReviewSummary {
  question_history: string;
  guess: string;
  hoped_change: string;
  episode: {
    situation?: string;
    body_feeling?: string;
    thought?: string;
    action?: string;
    after?: string;
    intensity?: number | null;
  };
  exceptions: {
    exception?: string;
    resources?: string;
  };
  linked_results: Array<{
    id: string;
    worksheet_id: string;
    worksheet_title: string;
    created_on: string;
    risk_level: string;
  }>;
  inquiry: Record<string, { stood_out?: string; fit?: string }>;
  letter_checks: Record<string, { fit?: string; note?: string }>;
  experiment: {
    own_idea?: string;
    obstacle?: string;
    plan_b?: string;
    stop_condition?: string;
    card_id?: string;
    planned_date?: string;
    saved_at?: string;
  };
  followup: {
    question_now?: string;
    next?: string;
    noticed?: string;
    learned?: string;
    completed_at?: string;
  };
  steps_done: string[];
  risk: {
    level: string;
    message?: string | null;
    show_emergency_resources: boolean;
  };
  boundary_notice: string;
  letter?: {
    title: string;
    opening?: string;
    check_options?: Array<{ value: string; label: string }>;
    sections: SupportiveReviewLetterSection[];
    closing?: string;
    safety_only?: boolean;
  };
  card_options?: Array<{
    id: string;
    title: string;
    purpose?: string;
    duration_minutes?: number | null;
  }>;
}

export async function getSupportiveReviewGuide(): Promise<SupportiveReviewGuide> {
  return requestDomainJson<SupportiveReviewGuide>("/api/supportive-review/guide", {
    fallbackMessage: "自助整理引导暂时无法读取。",
  });
}

export async function listSupportiveReviews(): Promise<{
  items: SupportiveReviewSummary[];
  count: number;
  boundary_notice: string;
}> {
  return requestDomainJson("/api/supportive-review/reviews", {
    fallbackMessage: "自助整理记录暂时无法读取。",
  });
}

export async function createSupportiveReview(payload: {
  question: string;
  question_history?: string;
  topic_id?: string;
}): Promise<SupportiveReviewDetail> {
  return requestDomainJson<SupportiveReviewDetail>("/api/supportive-review/reviews", {
    method: "POST",
    body: payload,
    idempotencyKey: createIdempotencyKey("support-review"),
    fallbackMessage: "创建自助整理失败，请稍后重试。",
  });
}

export async function getSupportiveReview(reviewId: string): Promise<SupportiveReviewDetail> {
  return requestDomainJson<SupportiveReviewDetail>(
    `/api/supportive-review/reviews/${encodeURIComponent(reviewId)}`,
    { fallbackMessage: "这份自助整理暂时无法打开。" },
  );
}

export async function updateSupportiveReview(
  reviewId: string,
  payload: {
    section:
      | "question"
      | "guess"
      | "episode"
      | "exceptions"
      | "scales"
      | "inquiry"
      | "letter_checks"
      | "experiment"
      | "followup";
    expected_version: number;
    data: Record<string, unknown>;
  },
): Promise<SupportiveReviewDetail> {
  return requestDomainJson<SupportiveReviewDetail>(
    `/api/supportive-review/reviews/${encodeURIComponent(reviewId)}`,
    {
      method: "PATCH",
      body: payload,
      fallbackMessage: "保存这次整理失败，请稍后重试。",
    },
  );
}

export async function deleteSupportiveReview(reviewId: string): Promise<{ id: string; deleted: boolean }> {
  return requestDomainJson<{ id: string; deleted: boolean }>(
    `/api/supportive-review/reviews/${encodeURIComponent(reviewId)}`,
    {
      method: "DELETE",
      fallbackMessage: "删除这份整理失败，请稍后重试。",
    },
  );
}

export const growthCommerceApi = {
  getProgressSummary,
  getPersonalBaseline,
  getPeerSceneCounts,
  getTrainingEffectiveness,
  getWeeklyReport,
  getDeepReportPreview,
  getLatestDeepReport,
  generateDeepReport,
  getTrainingPlan,
  saveTrainingPlanAssignment,
  getCommerceSkus,
  getMyEntitlements,
  createCommerceOrder,
  mockPayOrder,
  getSupportiveReviewGuide,
  listSupportiveReviews,
  createSupportiveReview,
  getSupportiveReview,
  updateSupportiveReview,
  deleteSupportiveReview,
};
