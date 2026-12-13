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

export type DeepReportWindowDays = 7 | 30 | 90;

export interface DeepReportPreview {
  window_days?: DeepReportWindowDays;
  eligible: boolean;
  record_count: number;
  threshold: number;
  initial_threshold?: number;
  deepened_threshold?: number;
  unlock_stage?: "locked" | "quick_trend" | "initial_preview" | "deepened" | string;
  sections_available: string[];
  section_labels?: Record<string, string>;
  entitled: boolean;
  commerce_enabled: boolean;
  payment_ready?: boolean;
  free_window_days?: number;
  commerce_suppression?: {
    suppressed?: boolean;
    scope?: string;
    until_iso?: string | null;
  };
  show_support_first: boolean;
  high_risk_active?: boolean;
  support_message?: string;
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

export interface DeepReportCoolingCardItem {
  card_id: string;
  title: string;
  practice_count: number;
  median_drop: number;
  summary?: string;
}

export interface DeepReportDrainWindowItem {
  scene: string;
  slot: string;
  slot_label?: string;
  cluster_id?: string;
  cluster_label?: string;
  count: number;
  median_intensity: number;
  drain_score: number;
}

export interface DeepReportFactorItem {
  code: string;
  label: string;
  load_index: number;
  relative_share: number;
  contributing_clusters?: string[];
  non_diagnostic?: boolean;
  available?: boolean;
}

export interface DeepReportPatternMap {
  title: string;
  unlock_stage: string;
  five_factor_available?: boolean;
  five_factor_reason?: string;
  top_drain_windows: DeepReportDrainWindowItem[];
  five_factor_profile: DeepReportFactorItem[];
  protective_strengths?: {
    top_cooling_cards?: DeepReportCoolingCardItem[];
    already_doing_well?: string[];
  };
  two_week_micro_route?: {
    stage?: string;
    week_1?: {
      focus_factor_code?: string;
      focus_factor_label?: string;
      micro_action?: string | null;
      suggested_card_ids?: string[];
    } | null;
    week_2?: {
      focus_factor_code?: string;
      focus_factor_label?: string;
      micro_action?: string | null;
      suggested_card_ids?: string[];
    } | null;
    note?: string;
  } | null;
  mapping_transparency?: {
    formula?: string;
    has_combined_total_score?: boolean;
    non_diagnostic?: boolean;
    cluster_counts?: Record<string, number>;
    boundary_notice?: string;
  };
}

export interface DeepReportPeriodRecordPreview {
  id: string;
  source_kind: string;
  scene: string;
  intensity: number | null;
  slot: string;
  summary: string;
}

export interface DeepReportPeriodDayItem {
  date: string;
  count: number;
  median_intensity: number | null;
  min_intensity: number | null;
  max_intensity: number | null;
  top_scene: string;
  records_preview: DeepReportPeriodRecordPreview[];
}

export interface DeepReportPeriodSeries {
  available: boolean;
  window_days: number;
  start_date: string;
  end_date: string;
  days: DeepReportPeriodDayItem[];
}

export interface DeepReportHourlySlotItem {
  slot: string;
  label: string;
  hours: string;
  count: number;
  median_intensity: number | null;
  drain_score: number;
  top_scene: string;
}

export interface DeepReportHourlyDrainProfile {
  available: boolean;
  slots: DeepReportHourlySlotItem[];
}

export interface DeepReportFactorDeltaItem {
  code: string;
  label: string;
  current_pct: number;
  previous_pct: number;
  delta_pct: number;
}

export interface DeepReportPreviousPeriodComparison {
  available: boolean;
  window_days: number;
  reason?: string;
  current_record_count: number;
  previous_record_count: number;
  current_median_intensity: number | null;
  previous_median_intensity: number | null;
  median_delta: number | null;
  factor_deltas: DeepReportFactorDeltaItem[];
}

export interface DeepReportWorkshopReflectionSummary {
  pie_shift?: {
    available: boolean;
    snapshot_count: number;
    earliest_summary: string;
    latest_summary: string;
    deltas: Array<{
      label: string;
      earliest_pct: number;
      latest_pct: number;
      delta_pct: number;
    }>;
  };
  experiment_evidence?: {
    available: boolean;
    completed_count: number;
    pending_count: number;
    avg_expected_severity: number | null;
    avg_actual_severity: number | null;
    avg_severity_drop: number | null;
    avg_expected_distress: number | null;
    avg_actual_distress: number | null;
    avg_distress_drop: number | null;
  };
  referee_volume_trend?: {
    available: boolean;
    count: number;
    avg_volume: number | null;
    latest_volume: number | null;
    latest_reply: string;
  };
  self_check_diff?: {
    available: boolean;
    history_count: number;
    eased_tiles: string[];
    new_tiles: string[];
    steady_tiles: string[];
  };
  top_effective_cards?: DeepReportCoolingCardItem[];
  prevention_summary?: {
    available: boolean;
    total_count: number;
    comparison_count: number;
    comparison_avg_drop: number | null;
    handoff_count: number;
    handoff_worked_count: number;
    latest_saved_at?: string;
  };
  repair_summary?: {
    available: boolean;
    total_count: number;
    warmth_count: number;
    latest_sentence: string;
    latest_saved_at?: string;
  };
  bedtime_summary?: {
    available: boolean;
    total_count: number;
    drawer_put_count: number;
    morning_checked_count: number;
    recent_steady_things: string[];
  };
  rule_summary?: {
    available: boolean;
    total_count: number;
    guide_count: number;
    error_layer_count: number;
    latest_guide: string;
  };
  assessment_longitudinal_diff?: {
    available: boolean;
    comparable_count: number;
    scales: Array<{
      worksheet_id: string;
      scale_title: string;
      latest_score: number;
      previous_score: number;
      delta: number;
      days_apart: number;
      direction_label: string;
    }>;
  };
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
  id?: string;
  report_version: string;
  window_days?: DeepReportWindowDays;
  window: {
    start: string;
    end: string;
    tz: string;
    days?: number;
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
  high_risk_active?: boolean;
  show_support_first?: boolean;
  support_message?: string;
  permanently_readable?: boolean;
  unlocked_by_order_id?: string;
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
  pattern_map?: DeepReportPatternMap;
  period_series?: DeepReportPeriodSeries;
  calendar_heatmap?: DeepReportPeriodSeries;
  hourly_drain_profile?: DeepReportHourlyDrainProfile;
  previous_period_comparison?: DeepReportPreviousPeriodComparison;
  workshop_reflection_summary?: DeepReportWorkshopReflectionSummary;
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
  paymentReady?: boolean;
  report: DeepReportSnapshot | null;
  message?: string;
}

export type TrainingPlanPhase = "start" | "practice" | "consolidate";
export type TrainingPlanCadence = "daily" | "every_other_day" | "three_per_week" | "weekly" | "as_needed";
export type TrainingFocusCapability = "body" | "thought" | "flexibility" | "repair";
export type TrainingPlanStatus = "active" | "paused" | "completed";

export interface TrainingPlanAssignment {
  id?: string;
  user_id?: string;
  phase: TrainingPlanPhase;
  cadence: TrainingPlanCadence;
  focus_capability?: TrainingFocusCapability | "" | null;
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
  high_risk_active?: boolean;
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
  focus_capability?: TrainingFocusCapability | "" | null;
  status: TrainingPlanStatus;
  start_date: string;
  goal_text: string;
}

export interface NotificationPreferenceRecord {
  id?: string;
  channel?: string;
  notification_type?: string;
  template_id?: string | null;
  subscription_mode?: string;
  consent_status?: "accepted" | "rejected" | "banned" | "consumed" | "unknown" | string;
  consented_at?: string | null;
  last_prompted_at?: string | null;
  revoked_at?: string | null;
  updated_at?: string | null;
}

export interface NotificationConfigResponse {
  available: boolean;
  send_enabled: boolean;
  notification_type?: string;
  template_id?: string | null;
  subscription_mode?: string;
  prompt_timing?: string;
  notice?: string;
  reason?: string;
  preference?: NotificationPreferenceRecord | null;
  degraded?: boolean;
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

function normalizeDeepWindowDays(windowDays?: DeepReportWindowDays): DeepReportWindowDays {
  return windowDays === 7 || windowDays === 90 ? windowDays : 30;
}

function readPaymentReadyFromError(error: DomainApiError): boolean | undefined {
  const details = error.details;
  if (details && typeof details === "object" && "payment_ready" in details) {
    return Boolean((details as { payment_ready?: unknown }).payment_ready);
  }
  return undefined;
}

export async function getDeepReportPreview(
  windowDays: DeepReportWindowDays = 30,
): Promise<DeepReportPreviewResult> {
  const days = normalizeDeepWindowDays(windowDays);
  try {
    const preview = await requestDomainJson<DeepReportPreview>(
      `/api/deep-report/preview?window_days=${days}`,
      {
        fallbackMessage: `近 ${days} 天模式图谱状态暂时无法读取。`,
      },
    );
    return { enabled: true, preview };
  } catch (error) {
    if (error instanceof DomainApiError && error.status === 404) {
      return { enabled: false, preview: null };
    }
    throw error;
  }
}

export async function getLatestDeepReport(
  windowDays: DeepReportWindowDays = 30,
): Promise<DeepReportFetchResult> {
  const days = normalizeDeepWindowDays(windowDays);
  try {
    const report = await requestDomainJson<DeepReportSnapshot | null>(
      `/api/deep-report/latest?window_days=${days}`,
      {
        fallbackMessage: `近 ${days} 天模式图谱快照暂时无法读取。`,
      },
    );
    return { enabled: true, entitlementRequired: false, report };
  } catch (error) {
    if (error instanceof DomainApiError) {
      if (error.status === 404) {
        return { enabled: false, entitlementRequired: false, report: null, message: "当前环境暂未开启模式图谱服务。" };
      }
      if (error.status === 403 && error.code === "entitlement_required") {
        return {
          enabled: true,
          entitlementRequired: true,
          paymentReady: readPaymentReadyFromError(error),
          report: null,
          message: error.message || "当前窗口暂未解锁，可先查看近 7 天基础速览。",
        };
      }
    }
    throw error;
  }
}

export async function generateDeepReport(
  windowDays: DeepReportWindowDays = 30,
): Promise<DeepReportFetchResult> {
  const days = normalizeDeepWindowDays(windowDays);
  try {
    const report = await requestDomainJson<DeepReportSnapshot>("/api/deep-report", {
      method: "POST",
      body: { window_days: days },
      idempotencyKey: createIdempotencyKey(`deep-report-w${days}`),
      fallbackMessage: `生成近 ${days} 天模式图谱失败，请稍后重试。`,
    });
    return { enabled: true, entitlementRequired: false, report };
  } catch (error) {
    if (error instanceof DomainApiError) {
      if (error.status === 404) {
        return { enabled: false, entitlementRequired: false, report: null, message: "当前环境暂未开启模式图谱服务。" };
      }
      if (error.status === 403 && error.code === "entitlement_required") {
        return {
          enabled: true,
          entitlementRequired: true,
          paymentReady: readPaymentReadyFromError(error),
          report: null,
          message: error.message || "当前窗口暂未解锁，可先查看近 7 天基础速览。",
        };
      }
    }
    throw error;
  }
}

export async function getTrainingPlan(): Promise<TrainingPlanResponse> {
  return requestDomainJson<TrainingPlanResponse>("/api/training-plan", {
    fallbackMessage: "个人练习计划暂时无法读取。",
  });
}

export async function saveTrainingPlanAssignment(
  body: TrainingPlanAssignmentInput,
): Promise<TrainingPlanAssignment> {
  // 后端 _normalize_assignment 要求所有传入字段均为字符串，禁止发送 null
  const normalizedBody: Record<string, string> = {
    phase: body.phase,
    cadence: body.cadence,
    focus_capability: typeof body.focus_capability === "string" ? body.focus_capability.trim() : "",
    status: body.status,
    start_date: body.start_date,
    goal_text: body.goal_text,
  };
  return requestDomainJson<TrainingPlanAssignment>("/api/training-plan/assignment", {
    method: "POST",
    body: normalizedBody,
    idempotencyKey: createIdempotencyKey("plan-assignment"),
    fallbackMessage: "保存练习节奏失败，请稍后重试。",
  });
}

export async function getNotificationConfig(): Promise<NotificationConfigResponse> {
  try {
    const data = await requestDomainJson<NotificationConfigResponse>("/api/notifications/config", {
      fallbackMessage: "提醒设置暂时无法读取。",
    });
    return {
      available: Boolean(data?.available),
      send_enabled: Boolean(data?.send_enabled),
      notification_type: data?.notification_type,
      template_id: data?.template_id ?? null,
      subscription_mode: data?.subscription_mode,
      prompt_timing: data?.prompt_timing,
      notice: data?.notice,
      reason: data?.reason,
      preference: data?.preference ?? null,
    };
  } catch {
    return {
      available: false,
      send_enabled: false,
      template_id: null,
      reason: "当前环境暂未开通订阅提醒，后续开放后可按需开启。",
      preference: null,
      degraded: true,
    };
  }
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
  getNotificationConfig,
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
