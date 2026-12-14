// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import { getUser } from "../authState";
import { createIdempotencyKey, DomainApiError, requestDomainJson } from "./httpClient";

/* ==========================================================================
   Types: Quick Cards (B1)
   ========================================================================== */

export type QuickCardGroupKey = "heat" | "after";

export interface QuickCardMetaItem {
  id: string;
  title: string;
  duration_minutes?: number | null;
  audio_file_id?: string;
}

export interface QuickCardGroupResponse {
  key: QuickCardGroupKey;
  label: string;
  cards: QuickCardMetaItem[];
}

export interface QuickCardsConfigResponse {
  version: string;
  ai_notice: string;
  groups: QuickCardGroupResponse[];
}

export interface TrainingCardItem {
  id: string;
  title: string;
  user_facing_title?: string;
  type?: string;
  purpose?: string;
  mechanism?: string;
  duration_minutes?: number | null;
  suitable_scene?: string;
  today_goal?: string;
  if_then?: string;
  anchor_15s?: string;
  hot_phrase?: string;
  calm_phrase?: string;
  plan_b?: string;
  age_bands?: string[];
  cluster_id?: string;
  theory_source?: string;
  suitable_for?: string[];
  not_suitable_for?: string[];
  tags?: string[];
  steps?: string[];
  example_phrase?: string;
  example?: string;
  stop_rules?: string[];
  reflection_questions?: string[];
  completion_criteria?: string;
  boundary_notice?: string;
  before_note_prompt?: string;
  after_note_prompt?: string;
  audio_file_id?: string;
  version?: string;
  minimum_dose?: {
    suggested_frequency?: string;
    minutes?: number;
  };
}

export interface MergedQuickCard {
  id: string;
  group: QuickCardGroupKey;
  title: string;
  duration_minutes: number;
  steps: string[];
  example_phrase: string;
  stop_rules: string[];
  audio_file_id: string;
  ai_notice: string;
}

export interface MergedQuickCardsBundle {
  groups: Record<QuickCardGroupKey, MergedQuickCard[]>;
  groupLabels: Record<QuickCardGroupKey, string>;
  ai_notice: string;
  fromCache: boolean;
}

/* ==========================================================================
   Types: Journey, Thermometer & Anchors (B2)
   ========================================================================== */

export interface TodayJourneyAction {
  type: string;
  title: string;
  description: string;
  button_label: string;
  url: string;
  source_type?: string;
  source_id?: string;
  estimated_minutes?: number | null;
}

export interface TodayJourneyResponse {
  state: string;
  primary_action: TodayJourneyAction | null;
  boundary_notice?: string;
}

export interface ThermometerReceipt {
  sequence_today: number;
  local_date: string;
  today_intensity_avg: number;
  recent_week_intensity_avg: number | null;
  messages: string[];
  practice_available?: boolean;
  boundary_notice?: string;
}

export interface EmotionThermometerRecord {
  id: string;
  user_id: string;
  intensity_level: number;
  valence_level?: number | null;
  arousal_level?: number | null;
  control_level?: number | null;
  emotion_label?: string;
  brief_text?: string;
  created_at: string;
  updated_at?: string;
  receipt?: ThermometerReceipt;
  risk_level?: string;
  safe_response?: string;
  risk_assessment?: {
    risk_level?: string;
    risk_tier?: string;
    safe_response?: string;
    allow_recommended_training_cards?: boolean;
    safety_state?: {
      current_tier?: string;
    };
  };
}

export interface EmotionThermometerDaySummary {
  count: number;
  min: number | null;
  max: number | null;
  avg: number | null;
  valence_avg?: number | null;
  arousal_avg?: number | null;
  control_avg?: number | null;
}

export type EmotionThermometerTrendRange = "today" | "7d" | "30d";

export interface EmotionThermometerDayResponse {
  user_id: string;
  date: string;
  items: EmotionThermometerRecord[];
  summary: EmotionThermometerDaySummary;
  boundary_notice?: string;
}

export interface EmotionThermometerDailySeriesItem {
  date: string;
  count: number;
  min: number;
  max: number;
  avg: number;
  latest_level: number;
  latest_emotion: string;
  latest_note: string;
  latest_at: string;
}

export interface EmotionThermometerTrendResponse {
  user_id: string;
  range: EmotionThermometerTrendRange | string;
  date: string;
  start_date: string;
  end_date: string;
  items: EmotionThermometerRecord[];
  daily_series: EmotionThermometerDailySeriesItem[];
  summary: EmotionThermometerDaySummary;
  boundary_notice?: string;
}

export interface ThermometerAnchorBand {
  min: number;
  max: number;
  label: string;
}

export interface PersonalThermometerAnchor {
  level: number;
  text: string;
}

export interface ThermometerAnchorsResponse {
  version: string;
  bands: ThermometerAnchorBand[];
  mine: PersonalThermometerAnchor[];
}

export interface SaveThermometerAnchorsResponse {
  anchors: PersonalThermometerAnchor[];
  risk_level?: string;
  safe_response?: string;
}

/* ==========================================================================
   Types: Diaries, Feedback, Ledger, Next-Step
   ========================================================================== */

export interface CreateDiaryPayload {
  goal_id?: string;
  scene: string;
  event_description: string;
  parent_emotion: string;
  parent_emotion_intensity: number;
  child_emotion?: string;
  child_emotion_intensity?: number;
  automatic_thought?: string;
  body_sensation?: string;
  behavior?: string;
  raw_text?: string;
  client_submission_id?: string;
}

export interface UpdateDiaryPayload {
  scene?: string;
  event_description?: string;
  parent_emotion?: string;
  parent_emotion_intensity?: number;
  child_emotion?: string;
  child_emotion_intensity?: number;
  automatic_thought?: string;
  body_sensation?: string;
  behavior?: string;
  raw_text?: string;
  expected_updated_at?: string;
}

export interface DiaryListResponse {
  items: DiaryRecord[];
  total?: number;
  limit?: number;
  offset?: number;
  keyword_truncated?: boolean;
  keyword_scan_limit?: number;
}

export interface DiaryRecord {
  id: string;
  user_id: string;
  scene: string;
  event_description: string;
  parent_emotion: string;
  parent_emotion_intensity?: number | null;
  child_emotion?: string | null;
  child_emotion_intensity?: number | null;
  automatic_thought?: string | null;
  body_sensation?: string | null;
  behavior?: string | null;
  raw_text?: string | null;
  event_time?: string | null;
  created_at: string;
  updated_at?: string | null;
  risk_level?: string;
  safe_response?: string;
}

export interface TrainingRecommendationRule {
  rule_id?: string;
  reason?: string;
  today_suggestion?: string;
  boundary_notice?: string;
  recommended_card_ids: string[];
  card_roles?: Array<{ card_id: string; role: string }>;
}

export interface FeedbackRiskInfo {
  risk_level: string;
  allow_recommended_training_cards?: boolean;
  safe_response?: string;
  boundary_notice?: string;
}

export interface FeedbackResult {
  id: string;
  diary_id?: string;
  rules_version?: string;
  tags?: string[];
  labels?: string[];
  trigger_summary?: string;
  pattern_summary?: string;
  supportive_feedback?: string;
  alternative_response?: string;
  recommended_card_ids?: string[];
  training_recommendation_rules?: TrainingRecommendationRule[];
  emotion_overview?: {
    primary_emotion?: string;
    intensity_level?: number | null;
    intensity_text?: string;
    scene?: string;
  };
  risk_level?: string;
  safe_response?: string;
  risk?: FeedbackRiskInfo;
  created_at?: string;
}

export type FeedbackEvaluationValue = "matches" | "partly_matches" | "does_not_match" | "uncomfortable";

export interface FeedbackLedgerPayload {
  source_type: "instant_feedback" | "training_recommendation" | "stage_report" | "message" | "weekly_report";
  source_id: string;
  content_version: string;
  evaluation: FeedbackEvaluationValue;
  reason_code?: string;
  reason_text?: string;
  note?: string;
  idempotency_key?: string;
}

export interface ContentNextStepItem {
  id: string;
  type: string;
  title: string;
  summary?: string;
  scene?: string;
  target_id?: string;
  url?: string;
}

export interface ContentNextStepResponse {
  id: string;
  next: ContentNextStepItem[];
}

/* ==========================================================================
   Types: Checkins, Supervision, Assessments, Events
   ========================================================================== */

export type CheckinHelpfulness = "helpful" | "neutral" | "not_helpful_yet";

export interface CreateCheckinPayload {
  card_id: string;
  diary_id?: string;
  completed?: boolean;
  emotion_before?: number;
  emotion_after?: number;
  reflection?: string;
  helpfulness_rating?: CheckinHelpfulness;
  skip_reason?: string;
  source_recommendation_id?: string;
  client_submission_id?: string;
}

export interface CheckinRecord {
  id: string;
  card_id: string;
  card_title?: string;
  diary_id?: string | null;
  completed: boolean;
  emotion_before?: number | null;
  emotion_after?: number | null;
  intensity_delta?: number | null;
  reflection?: string | null;
  helpfulness_rating?: string | null;
  skip_reason?: string | null;
  created_at: string;
  risk_level?: string;
  safe_response?: string;
  risk_assessment?: {
    risk_level?: string;
    risk_tier?: string;
    safe_response?: string;
    allow_recommended_training_cards?: boolean;
  };
}

export interface CheckinListCounts {
  total: number;
  completed: number;
  skipped: number;
  avg_delta: number | null;
  worsened_count: number;
  completion_rate: number;
}

export interface EffectiveCardItem {
  card_id: string;
  card_title?: string;
  completed_count: number;
  measured_count?: number;
  avg_cooling_delta: number | null;
  improved_count?: number;
  last_completed_at?: string | null;
}

export interface CheckinListResponse {
  items: CheckinRecord[];
  total?: number;
  counts?: CheckinListCounts;
  effective_cards?: EffectiveCardItem[];
  page?: number;
  page_size?: number;
  offset?: number;
  has_more?: boolean;
}

export interface InAppMessageItem {
  id: string;
  user_id?: string;
  message_type?: string;
  title: string;
  body?: string | null;
  source_type?: string | null;
  source_id?: string | null;
  sender_role?: string | null;
  status: "unread" | "read" | "withdrawn" | string;
  is_unread?: boolean;
  is_withdrawn?: boolean;
  created_at: string;
  read_at?: string | null;
}

export interface InAppMessageListResponse {
  items: InAppMessageItem[];
  count: number;
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
  unread_count: number;
}

export interface HomePatternProgress {
  record_count: number;
  initial_threshold: number;
  deepened_threshold: number;
  unlock_stage: string;
}

export interface HomeBootstrapSafetyState {
  risk_level?: string;
  risk_tier?: string;
  safety_route?: string;
  safe_response?: string;
  ui_action?: string;
  allow_recommended_training_cards?: boolean;
  show_support_first?: boolean;
  safety_state?: {
    current_tier?: string;
  };
}

export interface HomeBootstrapResponse {
  today_thermometer?: {
    date?: string;
    summary?: EmotionThermometerDaySummary;
    latest?: EmotionThermometerRecord | null;
  };
  recent_entry?: DiaryRecord | null;
  pattern_progress?: HomePatternProgress;
  safety_state?: HomeBootstrapSafetyState;
  unread_messages_count?: number;
}

export interface CreateSupervisionPayload {
  source_type?: "diary" | "assessment";
  source_id?: string;
  source_title?: string;
  message: string;
  contact?: string;
  risk_hint?: string;
  risk_level?: "low" | "medium" | "high";
  client_submission_id?: string;
}

export interface SupervisionRecord {
  id: string;
  status: string;
  source_type?: string | null;
  source_id?: string | null;
  source_title?: string | null;
  message: string;
  risk_level?: string;
  sla_notice?: string;
  boundary_notice?: string;
  risk?: FeedbackRiskInfo;
  created_at: string;
}

export interface MySupervisionRequestItem {
  id: string;
  message: string;
  source_type?: string | null;
  source_id?: string | null;
  source_title?: string | null;
  status: string;
  created_at: string;
  reply_text?: string | null;
  replied_at?: string | null;
  resolution_reason?: string | null;
}

export interface MySupervisionListResult {
  channelOpen: boolean;
  staffPreview?: boolean;
  items: MySupervisionRequestItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AssessmentResultSummary {
  id: string;
  worksheet_id?: string;
  worksheet_title?: string;
  created_at: string;
}

export type AttributionChannel = "gzh" | "sph" | "group" | "interview" | "other";

export interface SavedChannelAttribution {
  ch: AttributionChannel;
  firstSeenAt: string;
  reported: boolean;
}

/* ==========================================================================
   Constants & Helpers: Quick Card Cache & Pending Guest Sync
   ========================================================================== */

const QUICK_CARD_GROUPS_FALLBACK: Record<QuickCardGroupKey, string[]> = {
  heat: ["three_second_pause", "parent_body_signal_check", "parent_body_grounding", "emotion_naming"],
  after: ["parent_after_conflict_repair", "parent_repair_question"],
};

const QUICK_CARD_LABELS_FALLBACK: Record<QuickCardGroupKey, string> = {
  heat: "在气头上",
  after: "冲突过后",
};

const QUICK_CACHE_KEY = "safehome.web.quickCard.merged";
const QUICK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const QUICK_PENDING_CHECKINS_KEY = "safehome.web.quickCard.pendingCheckins";
const CHANNEL_STORAGE_KEY = "safehome.web.channel";
const ALLOWED_CHANNELS: readonly AttributionChannel[] = ["gzh", "sph", "group", "interview", "other"];

interface QuickCardCachePayload {
  savedAt: number;
  groups: Record<QuickCardGroupKey, MergedQuickCard[]>;
  groupLabels: Record<QuickCardGroupKey, string>;
  ai_notice: string;
}

function readQuickCardCache(): QuickCardCachePayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(QUICK_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as QuickCardCachePayload;
    if (!parsed?.savedAt || Date.now() - parsed.savedAt >= QUICK_CACHE_TTL_MS) return null;
    if (!parsed.groups?.heat || !parsed.groups?.after) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeQuickCardCache(payload: Omit<QuickCardCachePayload, "savedAt">): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(QUICK_CACHE_KEY, JSON.stringify({ ...payload, savedAt: Date.now() }));
  } catch {
    // Storage quota failures never block quick-card playback.
  }
}

export function getCachedQuickCards(): MergedQuickCardsBundle | null {
  const cached = readQuickCardCache();
  if (!cached) return null;
  return {
    groups: cached.groups,
    groupLabels: cached.groupLabels,
    ai_notice: cached.ai_notice || "",
    fromCache: true,
  };
}

/**
 * Concurrently fetches GET /api/cards/quick and GET /api/cards and merges steps,
 * example_phrase, and stop_rules dynamically by card id (never hardcoded).
 * Falls back to 7-day localStorage cache when offline.
 */
export async function getQuickCardsMerged(): Promise<MergedQuickCardsBundle> {
  try {
    const [quickData, listData] = await Promise.all([
      requestDomainJson<QuickCardsConfigResponse>("/api/cards/quick").catch(() => null),
      requestDomainJson<{ items: TrainingCardItem[] }>("/api/cards"),
    ]);

    const aiNotice = quickData?.ai_notice || "";
    const cardIdsByGroup: Record<QuickCardGroupKey, string[]> = {
      heat: [...QUICK_CARD_GROUPS_FALLBACK.heat],
      after: [...QUICK_CARD_GROUPS_FALLBACK.after],
    };
    const groupLabels: Record<QuickCardGroupKey, string> = {
      ...QUICK_CARD_LABELS_FALLBACK,
    };
    const metaById = new Map<string, QuickCardMetaItem>();

    if (quickData && Array.isArray(quickData.groups) && quickData.groups.length > 0) {
      for (const entry of quickData.groups) {
        if (entry.key !== "heat" && entry.key !== "after") continue;
        if (entry.label) groupLabels[entry.key] = entry.label;
        if (Array.isArray(entry.cards) && entry.cards.length > 0) {
          cardIdsByGroup[entry.key] = entry.cards.map((item) => item.id).filter(Boolean);
          for (const item of entry.cards) {
            if (item.id) metaById.set(item.id, item);
          }
        }
      }
    }

    const cardsById = new Map<string, TrainingCardItem>();
    for (const card of listData.items || []) {
      if (card?.id) cardsById.set(card.id, card);
    }

    const mergeGroup = (groupKey: QuickCardGroupKey): MergedQuickCard[] =>
      cardIdsByGroup[groupKey]
        .map((id): MergedQuickCard | null => {
          const card = cardsById.get(id);
          if (!card) return null;
          const meta = metaById.get(id);
          return {
            id: card.id,
            group: groupKey,
            title: meta?.title || card.user_facing_title || card.title || card.id,
            duration_minutes: Number(meta?.duration_minutes ?? card.duration_minutes ?? 1) || 1,
            steps: Array.isArray(card.steps) ? card.steps.filter(Boolean) : [],
            example_phrase: card.example_phrase || card.example || "",
            stop_rules: Array.isArray(card.stop_rules) ? card.stop_rules.filter(Boolean) : [],
            audio_file_id: meta?.audio_file_id || card.audio_file_id || "",
            ai_notice: aiNotice,
          };
        })
        .filter((item): item is MergedQuickCard => item !== null);

    const groups: Record<QuickCardGroupKey, MergedQuickCard[]> = {
      heat: mergeGroup("heat"),
      after: mergeGroup("after"),
    };

    if (groups.heat.length > 0 || groups.after.length > 0) {
      writeQuickCardCache({ groups, groupLabels, ai_notice: aiNotice });
    }

    return {
      groups,
      groupLabels,
      ai_notice: aiNotice,
      fromCache: false,
    };
  } catch (error) {
    const cached = getCachedQuickCards();
    if (cached) return cached;
    throw error;
  }
}

export function savePendingGuestQuickCheckin(payload: CreateCheckinPayload): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(QUICK_PENDING_CHECKINS_KEY);
    const list = raw ? (JSON.parse(raw) as CreateCheckinPayload[]) : [];
    const next = Array.isArray(list) ? [...list.slice(-19), payload] : [payload];
    window.localStorage.setItem(QUICK_PENDING_CHECKINS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
}

export function listPendingGuestQuickCheckins(): CreateCheckinPayload[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUICK_PENDING_CHECKINS_KEY);
    const parsed = raw ? (JSON.parse(raw) as CreateCheckinPayload[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function syncPendingGuestQuickCheckins(): Promise<number> {
  const pending = listPendingGuestQuickCheckins();
  if (!pending.length) return 0;
  const remaining: CreateCheckinPayload[] = [];
  let uploaded = 0;
  for (const item of pending) {
    try {
      await createCheckin(item);
      uploaded += 1;
    } catch {
      remaining.push(item);
    }
  }
  if (typeof window !== "undefined") {
    try {
      if (remaining.length) {
        window.localStorage.setItem(QUICK_PENDING_CHECKINS_KEY, JSON.stringify(remaining));
      } else {
        window.localStorage.removeItem(QUICK_PENDING_CHECKINS_KEY);
      }
    } catch {
      // Ignore storage cleanup errors.
    }
  }
  return uploaded;
}

/* ==========================================================================
   API Calls
   ========================================================================== */

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : "";
}

export function formatLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getTodayJourney(): Promise<TodayJourneyResponse> {
  return requestDomainJson<TodayJourneyResponse>("/api/journey/today");
}

export function getHomeBootstrap(): Promise<HomeBootstrapResponse> {
  return requestDomainJson<HomeBootstrapResponse>("/api/home/bootstrap");
}

export function listMyMessages(
  params: { page?: number; page_size?: number; status?: "" | "unread" | "read" } = {},
): Promise<InAppMessageListResponse> {
  const query = buildQuery({
    page: params.page ?? 1,
    page_size: params.page_size ?? 20,
    status: params.status || undefined,
  });
  return requestDomainJson<InAppMessageListResponse>(`/api/messages${query}`, {
    fallbackMessage: "消息列表暂时未能加载，请稍后再试。",
  });
}

export function getMyMessageDetail(messageId: string): Promise<InAppMessageItem> {
  return requestDomainJson<InAppMessageItem>(`/api/messages/${encodeURIComponent(messageId)}`, {
    fallbackMessage: "这条消息暂时没打开，请稍后再试。",
  });
}

export function markMyMessageRead(messageId: string): Promise<InAppMessageItem> {
  return requestDomainJson<InAppMessageItem>(`/api/messages/${encodeURIComponent(messageId)}/read`, {
    method: "POST",
    body: {},
  });
}

export function markAllMyMessagesRead(): Promise<{ updated?: number }> {
  return requestDomainJson<{ updated?: number }>("/api/messages/read-all", {
    method: "POST",
    body: {},
  });
}

export function createEmotionThermometer(payload: {
  intensity_level: number;
  valence_level?: number;
  arousal_level?: number;
  control_level?: number;
  emotion_label?: string;
  brief_text?: string;
  scene_cluster?: string;
  scene_label?: string;
}): Promise<EmotionThermometerRecord> {
  return requestDomainJson<EmotionThermometerRecord>("/api/emotion-thermometer", {
    method: "POST",
    body: payload,
  });
}

export function getEmotionThermometerDay(date?: string): Promise<EmotionThermometerDayResponse> {
  const query = buildQuery({ date: date || formatLocalDateKey() });
  return requestDomainJson<EmotionThermometerDayResponse>(`/api/emotion-thermometer/day${query}`);
}

export function getEmotionThermometerTrend(
  range: EmotionThermometerTrendRange = "today",
  date?: string,
): Promise<EmotionThermometerTrendResponse> {
  const query = buildQuery({ range, date: date || formatLocalDateKey() });
  return requestDomainJson<EmotionThermometerTrendResponse>(`/api/emotion-thermometer/trend${query}`);
}

export function deleteEmotionThermometer(id: string): Promise<{ id: string; deleted: boolean }> {
  return requestDomainJson<{ id: string; deleted: boolean }>(
    `/api/emotion-thermometer/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      fallbackMessage: "这条情绪温度记录暂时没能撤回，请稍后再试。",
    },
  );
}

export function getThermometerAnchors(): Promise<ThermometerAnchorsResponse> {
  return requestDomainJson<ThermometerAnchorsResponse>("/api/thermometer-anchors");
}

export function saveMyThermometerAnchors(
  anchors: PersonalThermometerAnchor[],
): Promise<SaveThermometerAnchorsResponse> {
  return requestDomainJson<SaveThermometerAnchorsResponse>("/api/thermometer-anchors/me", {
    method: "PUT",
    body: { anchors },
  });
}

export function createDiary(payload: CreateDiaryPayload): Promise<DiaryRecord> {
  const key = payload.client_submission_id || createIdempotencyKey("diary");
  return requestDomainJson<DiaryRecord>("/api/diaries", {
    method: "POST",
    body: { ...payload, client_submission_id: key },
    idempotencyKey: key,
  });
}

export function listDiaries(
  params: {
    date?: string;
    date_from?: string;
    date_to?: string;
    scene?: string;
    emotion?: string;
    q?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<DiaryListResponse> {
  const query = buildQuery(params);
  return requestDomainJson<DiaryListResponse>(`/api/diaries${query}`);
}

export function updateDiary(id: string, payload: UpdateDiaryPayload): Promise<DiaryRecord> {
  return requestDomainJson<DiaryRecord>(`/api/diaries/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: payload,
    fallbackMessage: "记录修改暂时没能保存，请稍后再试。",
  });
}

export function deleteDiary(
  id: string,
  expectedUpdatedAt?: string,
): Promise<{ id: string; deleted: boolean }> {
  const query = expectedUpdatedAt ? buildQuery({ expected_updated_at: expectedUpdatedAt }) : "";
  return requestDomainJson<{ id: string; deleted: boolean }>(
    `/api/diaries/${encodeURIComponent(id)}${query}`,
    {
      method: "DELETE",
      fallbackMessage: "记录删除暂时没能完成，请稍后再试。",
    },
  );
}

export function generateFeedback(payload: { diary_id: string }): Promise<FeedbackResult> {
  return requestDomainJson<FeedbackResult>("/api/feedback/generate", {
    method: "POST",
    body: payload,
  });
}

export function createFeedbackLedgerEntry(payload: FeedbackLedgerPayload): Promise<Record<string, unknown>> {
  const key = payload.idempotency_key || createIdempotencyKey("ledger");
  const reasonText = (payload.reason_text ?? payload.note ?? "").trim();
  return requestDomainJson<Record<string, unknown>>("/api/feedback-ledger", {
    method: "POST",
    body: {
      source_type: payload.source_type,
      source_id: payload.source_id,
      content_version: payload.content_version,
      evaluation: payload.evaluation,
      ...(payload.reason_code ? { reason_code: payload.reason_code } : {}),
      ...(reasonText ? { reason_text: reasonText } : {}),
    },
    idempotencyKey: key,
  });
}

export function getContentNextStep(id: string, riskLevel?: string): Promise<ContentNextStepResponse> {
  const query = buildQuery({ id, risk_level: riskLevel });
  return requestDomainJson<ContentNextStepResponse>(`/api/content-map/next-step${query}`, {
    fallbackOn404: { id, next: [] },
  });
}

export function listTrainingCards(): Promise<{ items: TrainingCardItem[]; preview_mode?: boolean }> {
  return requestDomainJson<{ items: TrainingCardItem[]; preview_mode?: boolean }>("/api/cards");
}

export function recommendTrainingCards(
  tags: string[],
  limit = 3,
): Promise<{ items: TrainingCardItem[]; matched_tags: string[] }> {
  const query = buildQuery({ tags: tags.join(","), limit });
  return requestDomainJson<{ items: TrainingCardItem[]; matched_tags: string[] }>(
    `/api/cards/recommend${query}`,
  );
}

export function createCheckin(payload: CreateCheckinPayload): Promise<CheckinRecord> {
  const key = payload.client_submission_id || createIdempotencyKey("checkin");
  return requestDomainJson<CheckinRecord>("/api/checkins", {
    method: "POST",
    body: {
      ...payload,
      completed: payload.completed ?? true,
      client_submission_id: key,
    },
    idempotencyKey: key,
  });
}

export function listCheckins(
  params: { limit?: number; offset?: number; page?: number; page_size?: number } = {},
): Promise<CheckinListResponse> {
  const query = buildQuery(params);
  return requestDomainJson<CheckinListResponse>(`/api/checkins${query}`);
}

export function createSupervisionRequest(payload: CreateSupervisionPayload): Promise<SupervisionRecord> {
  const key = payload.client_submission_id || createIdempotencyKey("supervision");
  return requestDomainJson<SupervisionRecord>("/api/supervision", {
    method: "POST",
    body: { ...payload, client_submission_id: key },
    idempotencyKey: key,
  });
}

export function withdrawSupervisionRequest(requestId: string): Promise<SupervisionRecord> {
  return requestDomainJson<SupervisionRecord>(
    `/api/supervision/${encodeURIComponent(requestId)}/withdraw`,
    {
      method: "POST",
      body: {},
      fallbackMessage: "这条督导留言暂时没能撤回，请稍后再试。",
    },
  );
}

export interface CompanionGoalRecord {
  id: string;
  user_id: string;
  scene: string;
  smart_goal: string;
  motivation?: string | null;
  start_date?: string | null;
  status: "active" | "paused" | "completed" | string;
  created_at: string;
  updated_at?: string | null;
  risk_level?: string;
  safe_response?: string;
}

export function listMyGoals(params: { status?: string; limit?: number } = {}): Promise<{
  items: CompanionGoalRecord[];
  total: number;
  counts?: { total: number; active: number; completed: number; paused: number };
}> {
  const query = buildQuery({ status: params.status, limit: params.limit ?? 20 });
  return requestDomainJson(`/api/goals${query}`, {
    fallbackMessage: "陪伴目标暂时未能读取。",
  });
}

export function createMyGoal(payload: {
  scene: string;
  smart_goal: string;
  motivation?: string;
  start_date?: string;
}): Promise<CompanionGoalRecord> {
  const key = createIdempotencyKey("goal");
  return requestDomainJson<CompanionGoalRecord>("/api/goals", {
    method: "POST",
    body: { ...payload, client_submission_id: key },
    idempotencyKey: key,
    fallbackMessage: "保存陪伴目标失败，请稍后再试。",
  });
}

export async function listMySupervisionRequests(
  params: { limit?: number; offset?: number } = {},
): Promise<MySupervisionListResult> {
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  const query = buildQuery({ limit, offset });
  try {
    const data = await requestDomainJson<{
      items?: MySupervisionRequestItem[];
      total?: number;
      limit?: number;
      offset?: number;
    }>(`/api/supervision/mine${query}`, {
      fallbackMessage: "督导留言列表暂时没读取到，请稍后重试。",
    });
    const items = Array.isArray(data.items) ? data.items : [];
    return {
      channelOpen: true,
      items,
      total: typeof data.total === "number" ? data.total : items.length,
      limit: typeof data.limit === "number" ? data.limit : limit,
      offset: typeof data.offset === "number" ? data.offset : offset,
    };
  } catch (err: unknown) {
    if (err instanceof DomainApiError) {
      if (err.status === 404 || err.code === "supervision_preconditions_unmet") {
        return { channelOpen: false, items: [], total: 0, limit, offset };
      }
      if (err.status === 403) {
        return { channelOpen: true, staffPreview: true, items: [], total: 0, limit, offset };
      }
    }
    throw err;
  }
}

export function listAssessmentResults(
  params: { limit?: number } = {},
): Promise<{ items: AssessmentResultSummary[] }> {
  const query = buildQuery(params);
  return requestDomainJson<{ items: AssessmentResultSummary[] }>(`/api/assessment-results${query}`, {
    fallbackOn404: { items: [] },
  });
}

export function trackProductEvent(
  eventName: string,
  metadata: Record<string, string | boolean> = {},
  clientEventId?: string,
): Promise<{ accepted: boolean; duplicate?: boolean }> {
  return requestDomainJson<{ accepted: boolean; duplicate?: boolean }>("/api/product-events", {
    method: "POST",
    body: {
      event_name: eventName,
      metadata,
      client_event_id: clientEventId,
    },
  });
}

/* ==========================================================================
   A3 Channel Attribution Helpers (?ch=gzh|sph|group|interview|other)
   ========================================================================== */

export function parseChannelFromSearch(search: string): AttributionChannel | null {
  try {
    const sp = new URLSearchParams(search || "");
    const raw = (sp.get("ch") || "").trim().toLowerCase();
    return ALLOWED_CHANNELS.includes(raw as AttributionChannel) ? (raw as AttributionChannel) : null;
  } catch {
    return null;
  }
}

export function getSavedChannelAttribution(): SavedChannelAttribution | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CHANNEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedChannelAttribution;
    if (!parsed?.ch || !ALLOWED_CHANNELS.includes(parsed.ch)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function rememberChannelFromSearch(search: string): SavedChannelAttribution | null {
  const ch = parseChannelFromSearch(search);
  const existing = getSavedChannelAttribution();
  if (existing) return existing;
  if (!ch || typeof window === "undefined") return null;
  const next: SavedChannelAttribution = {
    ch,
    firstSeenAt: new Date().toISOString(),
    reported: false,
  };
  try {
    window.localStorage.setItem(CHANNEL_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal.
  }
  return next;
}

export async function flushChannelAttribution(): Promise<boolean> {
  if (!getUser()) return false;
  const saved = getSavedChannelAttribution();
  if (!saved || saved.reported) return false;
  const day = formatLocalDateKey(new Date(saved.firstSeenAt));
  const clientEventId = `app_entry:${saved.ch}:${day}`;
  try {
    await trackProductEvent("app_entry", { channel: saved.ch }, clientEventId);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(CHANNEL_STORAGE_KEY, JSON.stringify({ ...saved, reported: true }));
    }
    return true;
  } catch {
    return false;
  }
}

export const CHANNEL_WELCOME_LABELS: Record<AttributionChannel, string> = {
  gzh: "欢迎从公众号来到心安处",
  sph: "欢迎从视频号来到心安处",
  group: "欢迎从家长共学社群来到心安处",
  interview: "感谢参与访谈与共创，欢迎来到心安处",
  other: "欢迎来到心安处",
};

/* ==========================================================================
   Emotion Vocabulary & Body Regions (aligned with content/emotion_vocabulary.json)
   ========================================================================== */

export interface EmotionCategory {
  code: string;
  label: string;
  polarity: "negative" | "positive";
  parent_words: string[];
  child_words: string[];
}

export interface BodyRegionGroup {
  label: string;
  words: string[];
}

export interface SelectedEmotionItem {
  word: string;
  custom: boolean;
  label?: string;
}

export const EMOTION_MAX_SELECTED = 3;
export const CUSTOM_EMOTION_MAX_LENGTH = 8;
export const BODY_NOTE_MAX_LENGTH = 40;
export const BODY_UNCLEAR_WORD = "说不清";
export const CHILD_UNKNOWN_WORD = "看不出来";

export const EMOTION_CATEGORIES: readonly EmotionCategory[] = [
  { code: "anxiety", label: "担心焦虑", polarity: "negative", parent_words: ["着急", "担心", "紧张", "焦虑"], child_words: ["紧张", "担心", "着急"] },
  { code: "fear", label: "害怕", polarity: "negative", parent_words: ["害怕", "慌张"], child_words: ["害怕", "慌张"] },
  { code: "anger", label: "生气", polarity: "negative", parent_words: ["生气", "愤怒"], child_words: ["生气", "愤怒"] },
  { code: "irritation", label: "烦躁", polarity: "negative", parent_words: ["烦躁", "不耐烦", "恼火"], child_words: ["烦躁", "不耐烦"] },
  { code: "sadness", label: "难过失望", polarity: "negative", parent_words: ["难过", "失望", "失落", "委屈"], child_words: ["委屈", "难过", "失落", "想哭"] },
  { code: "helplessness", label: "无力疲惫", polarity: "negative", parent_words: ["无力", "无助", "疲惫", "无奈"], child_words: ["无助", "泄气", "累"] },
  { code: "guilt", label: "内疚自责", polarity: "negative", parent_words: ["内疚", "自责", "后悔"], child_words: ["内疚", "后悔"] },
  { code: "shame", label: "难堪", polarity: "negative", parent_words: ["丢脸", "尴尬"], child_words: ["难为情", "丢脸"] },
  { code: "calm", label: "平静", polarity: "positive", parent_words: ["平静", "放松", "安心"], child_words: ["平静", "放松"] },
  { code: "positive", label: "开心欣慰", polarity: "positive", parent_words: ["开心", "欣慰", "骄傲", "感激", "有希望"], child_words: ["开心", "兴奋", "满足"] },
];

export const BODY_REGIONS: readonly BodyRegionGroup[] = [
  { label: "头", words: ["头胀", "头疼", "脑子发懵"] },
  { label: "胸口和呼吸", words: ["胸口紧", "心跳快", "呼吸急"] },
  { label: "肩颈和喉咙", words: ["肩膀紧", "脖子僵", "喉咙发紧"] },
  { label: "肚子", words: ["胃不舒服", "肚子发紧"] },
  { label: "手脚和全身", words: ["手发抖", "浑身发热", "没力气"] },
  { label: "其他", words: [BODY_UNCLEAR_WORD] },
];

export const DIARY_SCENE_OPTIONS = ["作业拖延", "睡前冲突", "手机使用", "出门准备", "亲子沟通"] as const;

export function composeEmotionString(selected: SelectedEmotionItem[]): string {
  return selected.map((item) => (item.custom && item.label ? `${item.word}（${item.label}）` : item.word)).join("、");
}

export function composeBodySensation(words: string[], note: string): string {
  const base = words.join("、");
  const extra = note.trim();
  if (!extra) return base;
  return base ? `${base}：${extra}` : extra;
}

export function displayStoredEmotion(stored?: string | null): string {
  return String(stored || "")
    .split("、")
    .map((token) => token.trim().replace(/（[^（）]+）$/, ""))
    .filter(Boolean)
    .join("、");
}

export function parseStoredEmotions(stored?: string | null): SelectedEmotionItem[] {
  const items: SelectedEmotionItem[] = [];
  const seen = new Set<string>();
  for (const raw of String(stored || "").split("、")) {
    const token = raw.trim();
    if (!token) continue;
    const match = token.match(/^([^（）]+)（([^（）]+)）$/);
    if (match) {
      const word = match[1].trim();
      const label = match[2].trim();
      if (word && !seen.has(word)) {
        seen.add(word);
        items.push({ word, custom: true, label });
      }
    } else if (!seen.has(token)) {
      seen.add(token);
      items.push({ word: token, custom: false });
    }
  }
  return items.slice(0, EMOTION_MAX_SELECTED);
}

/* ==========================================================================
   UP Training Library 3-Stage Grouping (aligned with utils/training-library.js)
   ========================================================================== */

export interface TrainingStageCategoryConfig {
  key: string;
  label: string;
  types?: string[];
  tags?: string[];
}

export interface TrainingStageConfig {
  level: number;
  title: string;
  subtitle: string;
  categories: TrainingStageCategoryConfig[];
}

export const TRAINING_STAGE_CONFIGS: readonly TrainingStageConfig[] = [
  {
    level: 1,
    title: "阶段一：认识和稳定情绪",
    subtitle: "先看见情绪，再让身体慢下来",
    categories: [
      { key: "awareness", label: "情绪觉察", types: ["emotion_awareness", "emotion_regulation", "mindfulness"] },
      { key: "body", label: "身体调节", types: ["body_awareness", "stress_management"], tags: ["body_awareness"] },
      { key: "pause", label: "暂停训练", tags: ["pause_before_response"] },
      { key: "expression", label: "情绪表达", types: ["emotion_expression", "expressive_task"] },
      { key: "self-support", label: "自我支持", types: ["self_support", "student_self_support", "parent_self_care", "resilience", "social_support"] },
    ],
  },
  {
    level: 2,
    title: "阶段二：改变想法和行为",
    subtitle: "从自动反应转向更有帮助的回应",
    categories: [
      { key: "reframe", label: "认知调整", types: ["cognitive_flexibility", "attribution_retraining", "psychological_flexibility", "worry_management"] },
      { key: "thought-record", label: "替代想法", types: ["cbt", "student_cbt"] },
      { key: "communication", label: "沟通表达", types: ["behavior_substitution"] },
      { key: "small-steps", label: "小步行动", types: ["behavior_activation", "health_behavior", "values_action", "motivation", "positive_cognition", "strengths_use", "curiosity"] },
    ],
  },
  {
    level: 3,
    title: "阶段三：改善亲子关系",
    subtitle: "先连接，再讨论问题",
    categories: [
      { key: "nonjudgmental", label: "非评判陪伴", types: ["nonjudgmental_response", "parent_reflection", "mentalizing"] },
      { key: "repair", label: "关系修复", types: ["relationship_repair", "parent_support", "parent_up"] },
      { key: "positive", label: "积极互动", types: ["parent_child_communication"] },
      { key: "relationship", label: "关系探索练习", types: ["relationship_growth"] },
    ],
  },
];

export interface GroupedTrainingCategory {
  key: string;
  label: string;
  cards: TrainingCardItem[];
}

export interface GroupedTrainingStage {
  level: number;
  title: string;
  subtitle: string;
  categories: GroupedTrainingCategory[];
}

function cardMatchesCategory(category: TrainingStageCategoryConfig, card: TrainingCardItem): boolean {
  if (card.type && category.types?.includes(card.type)) return true;
  const tags = Array.isArray(card.tags) ? card.tags : [];
  return Boolean(category.tags?.some((tag) => tags.includes(tag)));
}

export function groupTrainingCardsByStage(cards: TrainingCardItem[]): GroupedTrainingStage[] {
  const claimed = new Set<string>();
  const stages: GroupedTrainingStage[] = TRAINING_STAGE_CONFIGS.map((stage) => ({
    level: stage.level,
    title: stage.title,
    subtitle: stage.subtitle,
    categories: stage.categories.map((cat) => {
      const matched = cards.filter((card) => card.id && !claimed.has(card.id) && cardMatchesCategory(cat, card));
      matched.forEach((c) => claimed.add(c.id));
      return { key: cat.key, label: cat.label, cards: matched };
    }),
  }));

  const others = cards.filter((card) => card.id && !claimed.has(card.id));
  if (others.length > 0 && stages.length > 0) {
    stages[stages.length - 1].categories.push({ key: "other", label: "更多练习", cards: others });
  }

  return stages
    .map((stage) => ({
      ...stage,
      categories: stage.categories.filter((cat) => cat.cards.length > 0),
    }))
    .filter((stage) => stage.categories.length > 0);
}

/* ==========================================================================
   Greeting & Route Mapping Helpers
   ========================================================================== */

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function buildCompanionGreeting(now: Date = new Date()): { greeting: string; dateText: string } {
  const mins = now.getHours() * 60 + now.getMinutes();
  let greeting = "夜深了";
  if (mins >= 300 && mins < 540) greeting = "早上好";
  else if (mins >= 540 && mins < 690) greeting = "上午好";
  else if (mins >= 690 && mins < 810) greeting = "中午好";
  else if (mins >= 810 && mins < 1080) greeting = "下午好";
  else if (mins >= 1080 && mins < 1380) greeting = "晚上好";

  const dateText = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
  return { greeting, dateText };
}

/** Maps miniprogram journey URLs returned by /api/journey/today to web companion routes. */
export function mapMiniprogramUrlToWeb(rawUrl: string): string {
  const url = String(rawUrl || "").trim();
  if (!url) return "/companion";
  if (url.startsWith("/companion") || url.startsWith("/emergency") || url.startsWith("/login") || url.startsWith("/assessment")) {
    return url;
  }
  const [pathPart, queryPart] = url.split("?");
  const suffix = queryPart ? `?${queryPart}` : "";
  if (pathPart.includes("message-detail")) {
    const sp = new URLSearchParams(queryPart || "");
    const msgId = (sp.get("id") || "").trim();
    return msgId ? `/companion?message=${encodeURIComponent(msgId)}` : "/companion?inbox=1";
  }
  if (pathPart.includes("message")) return "/companion?inbox=1";
  if (pathPart.includes("diary")) return `/companion/diary${suffix}`;
  if (pathPart.includes("thermometer")) return `/companion/thermometer${suffix}`;
  if (pathPart.includes("training") || pathPart.includes("checkin") || pathPart.includes("task-detail")) return `/companion/training${suffix}`;
  if (pathPart.includes("supervision")) return `/companion/supervision${suffix}`;
  if (pathPart.includes("emergency")) return "/emergency";
  if (pathPart.includes("weekly-report") || pathPart.includes("growth") || pathPart.includes("personalized-plan")) return `/companion/growth${suffix}`;
  if (pathPart.includes("course") || pathPart.includes("program")) return `/companion/courses${suffix}`;
  if (pathPart.includes("hot-topics") || pathPart.includes("library")) return `/companion/library${suffix}`;
  if (pathPart.includes("assessment")) return `/assessment${suffix}`;
  if (pathPart.includes("login")) return `/login${suffix}`;
  return "/companion";
}

export function isHighRiskTriggered(payload?: {
  risk_level?: string | null;
  safe_response?: string | null;
  risk_assessment?: {
    risk_level?: string | null;
    risk_tier?: string | null;
    allow_recommended_training_cards?: boolean;
  } | null;
  risk?: {
    risk_level?: string | null;
    risk_tier?: string | null;
    safe_response?: string | null;
    allow_recommended_training_cards?: boolean;
  } | null;
} | null): boolean {
  if (!payload) return false;
  if (payload.risk_level === "high") return true;
  if (payload.risk?.risk_level === "high" || payload.risk?.risk_tier === "high") return true;
  if (payload.risk?.allow_recommended_training_cards === false) return true;
  if (payload.risk_assessment?.risk_level === "high" || payload.risk_assessment?.risk_tier === "high") {
    return true;
  }
  if (payload.risk_assessment?.allow_recommended_training_cards === false) return true;
  return false;
}

/* ==========================================================================
   松动完美工坊与内容库云同步（BE-16 / P7-02 / W16-01 / GET & POST /api/perfectionism/state）
   与小程序 utils/perfectionismFlow.js 共享全部 22 键契约，
   version 乐观锁，409 时返回最新快照供合并重试。
   ========================================================================== */

export interface PerfectionismCloudState {
  value_weights: Record<string, number>;
  judge_scales: Record<string, number>;
  imperfection_list: Array<Record<string, unknown> | string>;
  repair_records: Array<Record<string, unknown> | string>;
  self_check_grid: Record<string, boolean>;
  desired_value_weights?: Record<string, number>;
  pie_snapshots?: Array<Record<string, unknown>>;
  custom_swaps?: Array<Record<string, unknown>>;
  tonight_phrases?: Array<Record<string, unknown> | string>;
  referee_rewrites?: Array<Record<string, unknown>>;
  cool_down_notes?: Array<Record<string, unknown>>;
  rule_rewrites?: Array<Record<string, unknown> | string>;
  bedtime_closures?: Array<Record<string, unknown> | string>;
  prevention_notes?: Array<Record<string, unknown> | string>;
  self_check_history?: Array<Record<string, unknown> | string>;
  if_then_anchors?: Array<Record<string, unknown> | string>;
  effective_phrases?: Array<Record<string, unknown> | string>;
  custom_scenes?: Array<Record<string, unknown> | string>;
  saved_knowledge_card_ids?: string[];
  read_knowledge_card_ids?: string[];
  weekly_plan_anchors?: Record<string, unknown> | Array<unknown>;
  workshop_mastery?: Record<string, Record<string, number | string>>;
}

export interface PerfectionismSnapshot {
  state: PerfectionismCloudState;
  version: number;
  risk_level?: string;
  safe_response?: string;
  risk_assessment?: {
    risk_level?: string;
    risk_tier?: string;
    risk_subtype?: string | null;
    safe_response?: string;
    allow_recommended_training_cards?: boolean;
  };
}

export interface PerfectionismListPatchOps<T = Record<string, unknown> | string> {
  upsert?: Array<Record<string, unknown> & { id: string | number }>;
  remove_ids?: Array<string | number>;
  add?: Array<T>;
  remove?: Array<T>;
}

export interface PerfectionismMasteryDeltaEntry {
  l1?: number;
  l2?: number;
  l3?: number;
  count?: number;
  practice_count?: number;
  last_stamp_code?: string;
  updated_at?: string;
  [metric: string]: number | string | undefined;
}

export type PerfectionismMasteryDeltas = Record<string, PerfectionismMasteryDeltaEntry>;

export interface PerfectionismMergePatch {
  value_weights?: Record<string, number>;
  desired_value_weights?: Record<string, number>;
  judge_scales?: Record<string, number>;
  self_check_grid?: Record<string, boolean>;
  weekly_plan_anchors?: Record<string, unknown>;
  workshop_mastery?: Record<string, Record<string, number | string>>;
  imperfection_list?: PerfectionismListPatchOps;
  repair_records?: PerfectionismListPatchOps;
  pie_snapshots?: PerfectionismListPatchOps;
  custom_swaps?: PerfectionismListPatchOps;
  tonight_phrases?: PerfectionismListPatchOps;
  referee_rewrites?: PerfectionismListPatchOps;
  cool_down_notes?: PerfectionismListPatchOps;
  rule_rewrites?: PerfectionismListPatchOps;
  bedtime_closures?: PerfectionismListPatchOps;
  prevention_notes?: PerfectionismListPatchOps;
  self_check_history?: PerfectionismListPatchOps;
  if_then_anchors?: PerfectionismListPatchOps;
  effective_phrases?: PerfectionismListPatchOps;
  custom_scenes?: PerfectionismListPatchOps;
  saved_knowledge_card_ids?: PerfectionismListPatchOps<string>;
  read_knowledge_card_ids?: PerfectionismListPatchOps<string>;
}

export interface PerfectionismMergePayload {
  expected_version?: number;
  patch?: PerfectionismMergePatch;
  mastery_deltas?: PerfectionismMasteryDeltas;
}

export interface PerfectionismMergeReceipt {
  version: number;
  risk_level?: string;
  safe_response?: string;
  risk_assessment?: {
    risk_level?: string;
    risk_tier?: string;
    risk_subtype?: string | null;
    safe_response?: string;
    allow_recommended_training_cards?: boolean;
  };
}

export function getPerfectionismState(): Promise<PerfectionismSnapshot> {
  return requestDomainJson<PerfectionismSnapshot>("/api/perfectionism/state", {
    fallbackMessage: "工坊云端记录暂时没取到，本机记录照常可用。",
  });
}

export function savePerfectionismState(state: PerfectionismCloudState, expectedVersion: number): Promise<PerfectionismSnapshot> {
  return requestDomainJson<PerfectionismSnapshot>("/api/perfectionism/state", {
    method: "POST",
    body: { state, expected_version: Math.max(0, Math.floor(expectedVersion) || 0) },
    fallbackMessage: "工坊记录暂时没同步到云端，已先保存在本机。",
  });
}

export function mergePerfectionismState(
  payload: PerfectionismMergePayload,
  idempotencyKey?: string,
): Promise<PerfectionismMergeReceipt> {
  const key = String(idempotencyKey || "").trim() || createIdempotencyKey("pf-merge");
  const body: Record<string, unknown> = {};
  if (typeof payload.expected_version === "number" && Number.isFinite(payload.expected_version)) {
    body.expected_version = Math.max(0, Math.floor(payload.expected_version));
  }
  if (payload.patch && Object.keys(payload.patch).length > 0) {
    body.patch = payload.patch;
  }
  if (payload.mastery_deltas && Object.keys(payload.mastery_deltas).length > 0) {
    body.mastery_deltas = payload.mastery_deltas;
  }
  return requestDomainJson<PerfectionismMergeReceipt>("/api/perfectionism/state/merge", {
    method: "PATCH",
    body,
    idempotencyKey: key,
    fallbackMessage: "工坊记录暂时没同步到云端，已先保存在本机。",
  });
}

/* ==========================================================================
   成长水墨长卷只读契约（S17-01 / S17-08）
   GET /api/progress-summary/ink-scroll?window_days=7|30|90&current_tension=0..10
   ========================================================================== */

export type InkScrollWindowDays = 7 | 30 | 90;

export interface InkScrollHotlineItem {
  number: string;
  official_name: string;
}

export interface InkScrollWorkshopStamp {
  workshop_key: string;
  title: string;
  count: number;
  last_date: string | null;
  undated_count: number;
  source: "records" | "product_events" | null;
  step_count: number;
  lifetime_counters: Record<string, number>;
}

export interface InkScrollResumeLink {
  workshop_key: string;
  path: string;
}

export interface InkScrollObservationOverview {
  count: number;
  measured_count: number;
  avg: number | null;
}

export interface InkScrollEffectiveCardItem {
  card_title: string;
  completed_count: number;
  measured_count: number;
  avg_cooling_delta: number | null;
  improved_count: number;
  last_completed_at: string;
}

export interface InkScrollAssessmentComparison {
  worksheet_title: string;
  date_iso: string;
  comparable_to_previous: boolean;
  total_delta: number | null;
}

export type InkScrollChapter =
  | {
      key: "observations";
      thermometer: InkScrollObservationOverview;
      diaries: InkScrollObservationOverview;
    }
  | {
      key: "practice";
      effective_cards: InkScrollEffectiveCardItem[];
      if_then_anchors: {
        count: number;
        undated_count: number;
        worked_count: number;
      };
    }
  | {
      key: "self_check_history";
      history_count: number;
      undated_count: number;
      available: boolean;
      eased_tiles: string[];
      new_tiles: string[];
    }
  | {
      key: "assessments";
      comparisons: InkScrollAssessmentComparison[];
    };

export interface InkScrollExportCardSummary {
  workshop_counts: Record<string, number>;
  eased_tiles: string[];
  effective_card_titles: string[];
}

export interface InkScrollResponse {
  quiet_safety_mode: boolean;
  export_allowed: boolean;
  window_days?: InkScrollWindowDays | number;
  start_date?: string;
  end_date?: string;
  chapters: InkScrollChapter[];
  workshop_stamps: InkScrollWorkshopStamp[];
  highlights: string[];
  resume_links: InkScrollResumeLink[];
  export_card_summary?: InkScrollExportCardSummary;
  message?: string;
  hotlines?: InkScrollHotlineItem[];
}

export interface GetInkScrollParams {
  window_days?: InkScrollWindowDays;
  current_tension?: number;
}

export function getInkScroll(params: GetInkScrollParams = {}): Promise<InkScrollResponse> {
  const windowDays =
    params.window_days === 7 || params.window_days === 30 || params.window_days === 90
      ? params.window_days
      : undefined;
  const rawTension = params.current_tension;
  const currentTension =
    typeof rawTension === "number" && Number.isFinite(rawTension)
      ? Math.max(0, Math.min(10, Math.round(rawTension)))
      : undefined;
  const query = buildQuery({
    window_days: windowDays,
    current_tension: currentTension,
  });
  return requestDomainJson<InkScrollResponse>(`/api/progress-summary/ink-scroll${query}`, {
    fallbackMessage: "成长长卷暂时没加载出来，请稍后再试。",
  });
}

/* ==========================================================================
   循证下一步轻建议只读契约（S17-09 / S17-10b）
   GET /api/home/next-light-step?child_stage=all|preschool|primary|teen&current_tension=0..10
   ========================================================================== */

export type NextLightStepChildStage = "all" | "preschool" | "primary" | "teen";
export type NextLightStepTier = "l1" | "l2" | "l3";

export interface NextLightStepItem {
  kind: "card" | "workshop" | "grounding";
  card_id?: string;
  workshop_key?: string;
  tier?: NextLightStepTier;
  title: string;
  route: string;
  rationale_cn: string;
  avg_cooling_delta?: number | null;
  measured_count?: number;
}

export interface NextLightStepHotlineItem {
  number: string;
  official_name: string;
}

export interface NextLightStepResponse {
  quiet_safety_mode: boolean;
  child_stage?: NextLightStepChildStage | string;
  primary_step: NextLightStepItem;
  secondary_steps: NextLightStepItem[];
  avg_cooling_delta?: number | null;
  message?: string;
  hotlines?: NextLightStepHotlineItem[];
}

export interface GetNextLightStepParams {
  child_stage?: NextLightStepChildStage | string;
  current_tension?: number;
}

const VALID_NEXT_LIGHT_STEP_STAGES = new Set<NextLightStepChildStage>([
  "all",
  "preschool",
  "primary",
  "teen",
]);

export function getNextLightStep(
  params: GetNextLightStepParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<NextLightStepResponse> {
  const rawStage = String(params.child_stage || "")
    .trim()
    .toLowerCase() as NextLightStepChildStage;
  const childStage = VALID_NEXT_LIGHT_STEP_STAGES.has(rawStage) ? rawStage : undefined;
  const rawTension = params.current_tension;
  const currentTension =
    typeof rawTension === "number" && Number.isFinite(rawTension)
      ? Math.max(0, Math.min(10, Math.round(rawTension)))
      : undefined;
  const query = buildQuery({
    child_stage: childStage,
    current_tension: currentTension,
  });
  return requestDomainJson<NextLightStepResponse>(`/api/home/next-light-step${query}`, {
    signal: options.signal,
    fallbackMessage: "此刻的下一步建议暂时没加载出来，请稍后再试。",
  });
}

/* ==========================================================================
   支持性测评历次记录纵向对比（P7-02 / P7-06）
   GET /api/assessment-results/history?worksheet_id=<id>&limit=20
   ========================================================================== */

export interface AssessmentHistoryDimensionPoint {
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
  band_label?: string;
}

export interface AssessmentHistoryPoint {
  id: string;
  created_at: string;
  total_score?: number | null;
  dimensions: AssessmentHistoryDimensionPoint[];
  worksheet_version?: string | null;
  scoring_version?: string | null;
  comparable_to_previous: boolean;
  total_delta?: number | null;
  dimension_deltas: Record<string, number>;
}

export interface AssessmentHistoryResponse {
  worksheet_id: string;
  count: number;
  comparable_pairs: number;
  points: AssessmentHistoryPoint[];
  latest_delta?: {
    total_delta?: number | null;
    dimension_deltas?: Record<string, number>;
  } | null;
}

export function getAssessmentResultHistory(
  worksheetId: string,
  limit = 20,
): Promise<AssessmentHistoryResponse> {
  const query = buildQuery({ worksheet_id: worksheetId, limit });
  return requestDomainJson<AssessmentHistoryResponse>(`/api/assessment-results/history${query}`, {
    fallbackOn404: {
      worksheet_id: worksheetId,
      count: 0,
      comparable_pairs: 0,
      points: [],
      latest_delta: null,
    },
  });
}
