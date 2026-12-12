// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import type { ApiResponse } from "../../../../../shared/types/api";
import { getToken } from "../authState";
import { buildApiUrl, DomainApiError, requestDomainJson } from "./httpClient";

export type GroupInsightsWindow = 30 | 90 | 180 | 365;

export const GROUP_INSIGHTS_WINDOWS: readonly GroupInsightsWindow[] = [30, 90, 180, 365];

export interface GroupInsightsThresholds {
  minimum_participants: number;
  minimum_cell_participants: number;
  minimum_week_participants: number;
}

export interface GroupInsightsIntensityBand {
  key: string;
  label: string;
  record_count: number;
  record_share: number;
}

export interface GroupInsightsCategoryRow {
  label: string;
  record_count: number;
  participant_count: number;
  record_share: number;
  participant_share: number;
  average_intensity: number | null;
}

export interface GroupInsightsHiddenSummary {
  hidden_category_count: number;
  hidden_record_count: number;
  omitted_category_count: number;
}

export interface GroupInsightsWeeklyTrendItem {
  week_start: string;
  participant_count: number;
  record_count: number;
  average_intensity: number | null;
}

export interface GroupInsightsWeeklyTrend {
  method: string;
  minimum_week_participants: number;
  items: GroupInsightsWeeklyTrendItem[];
  suppressed_week_count: number;
}

export interface GroupInsightsParentChildPair {
  parent_emotion: string;
  child_emotion: string;
  record_count: number;
  participant_count: number;
  share_of_parent_emotion: number;
  average_parent_intensity: number | null;
  average_child_intensity: number | null;
}

export interface GroupInsightsParentChild {
  method: string;
  paired_record_count: number;
  pairs: GroupInsightsParentChildPair[];
  hidden_pair_count: number;
  causal_interpretation_allowed: boolean;
}

export interface GroupInsightsSceneEmotionLink {
  scene: string;
  emotion: string;
  record_count: number;
  participant_count: number;
  share_in_scene: number;
  share_overall: number;
  lift: number;
  average_intensity: number | null;
}

export interface GroupInsightsSceneEmotion {
  method: string;
  links: GroupInsightsSceneEmotionLink[];
  hidden_link_count: number;
  omitted_link_count: number;
}

export interface GroupInsightsCentralEmotion {
  emotion: string;
  linked_emotion_count: number;
  link_strength: number;
}

export interface GroupInsightsStrongestLink {
  emotion_a: string;
  emotion_b: string;
  participant_count: number;
}

export interface GroupInsightsPersistence {
  method: string;
  persistent_link_count: number;
  link_count: number;
  persistence_rate: number | null;
}

export interface GroupInsightsEmotionCooccurrence {
  method: string;
  node_definition: string;
  edge_definition: string;
  node_count: number;
  edge_count: number;
  hidden_node_count: number;
  density: number;
  average_clustering: number;
  degree_centralization: number;
  component_count: number;
  central_emotions: GroupInsightsCentralEmotion[];
  strongest_links: GroupInsightsStrongestLink[];
  persistence: GroupInsightsPersistence;
  individual_metrics: boolean;
}

export interface GroupInsightsAffect {
  method: string;
  average_intensity: number | null;
  median_intensity: number | null;
  intensity_bands: GroupInsightsIntensityBand[];
  emotions: GroupInsightsCategoryRow[];
  emotion_hidden: GroupInsightsHiddenSummary;
  scenes: GroupInsightsCategoryRow[];
  scene_hidden: GroupInsightsHiddenSummary;
  weekly_trend: GroupInsightsWeeklyTrend;
  parent_child: GroupInsightsParentChild;
}

export interface GroupInsightsNetwork {
  scene_emotion: GroupInsightsSceneEmotion;
  emotion_cooccurrence: GroupInsightsEmotionCooccurrence;
}

export interface GroupInsightsBase {
  schema: string;
  generated_at: string;
  window_days: number;
  window_options: number[];
  scope: "assigned_participants" | "all_participants" | string;
  data_mode: string;
  thresholds: GroupInsightsThresholds;
  consent_rule: string;
  raw_text_included: boolean;
  individual_results_included: boolean;
  boundary_notice: string;
}

export interface GroupInsightsSuppressed extends GroupInsightsBase {
  availability: "suppressed";
  participant_count: null;
  participant_count_band: string;
  reason: string;
}

export interface GroupInsightsAvailable extends GroupInsightsBase {
  availability: "available";
  participant_count: number;
  participant_count_band: null;
  record_count: number;
  usable_record_count: number;
  excluded_record_count: number;
  summary_text: string;
  affect: GroupInsightsAffect;
  network: GroupInsightsNetwork;
}

export type GroupInsightsPayload = GroupInsightsSuppressed | GroupInsightsAvailable;

export interface ResearchAssessmentCatalogItem {
  id: string;
  title: string;
  category: string;
  question_count: number;
}

export interface ParticipantAssessmentScoreRange {
  minimum?: number | null;
  maximum?: number | null;
}

export interface ParticipantAssessmentDimension {
  label: string;
  score: number | string | null;
  score_range?: ParticipantAssessmentScoreRange | null;
}

export interface ParticipantAssessmentAnswer {
  question_id: string;
  prompt: string;
  answer: string;
}

export interface ParticipantAssessmentDetail {
  id: string;
  worksheet_id: string;
  worksheet_title: string;
  created_at: string;
  total_score: number | null;
  result_summary: string;
  dimensions: ParticipantAssessmentDimension[];
  answers: ParticipantAssessmentAnswer[];
}

export type AssessmentInvitationState = "sent" | "read" | "completed" | "withdrawn";

export interface AssessmentInvitationItem {
  id: string;
  worksheet_id: string;
  worksheet_title: string;
  title: string;
  status: string;
  state: AssessmentInvitationState | string;
  created_at: string;
  read_at?: string | null;
  result_id?: string | null;
  completed_at?: string | null;
}

export interface SentAssessmentInvitation {
  id: string;
  title: string;
  body: string;
  message_type: string;
  source_type?: string | null;
  source_id?: string | null;
  status: string;
  created_at: string;
}

export type ResearchWideExportType =
  | "assessment_person_wide"
  | "assessment_wide"
  | "assessment_items"
  | "texts";

export type ResearchTextSourceKey =
  | "diaries"
  | "checkins"
  | "thermometer"
  | "assessment_answers";

export interface ResearchTextSourceOption {
  id: ResearchTextSourceKey;
  label: string;
  description: string;
}

export const RESEARCH_TEXT_SOURCES: readonly ResearchTextSourceOption[] = [
  { id: "diaries", label: "情绪日记", description: "事件经过、自动想法、身体感受与行为描述" },
  { id: "checkins", label: "练习感想", description: "训练卡练习后的个人复盘文本" },
  { id: "thermometer", label: "情绪温度计备注", description: "快速记录情绪温度时附带的简短文字" },
  { id: "assessment_answers", label: "量表里的文字作答", description: "量表内开放式非选项题目的自由填写内容" },
];

export type ResearchExportFormat = "csv_bom" | "csv" | "tsv" | "json" | "codebook";
export type ResearchMissingValue = "blank" | "NA" | "-99";
export type ResearchExportAudience = "all" | "parent" | "student" | "adult";
export type ResearchExportLimit = number | "all";

export interface ResearchExportParams {
  type: ResearchWideExportType | string;
  worksheet_id?: string;
  worksheet_ids?: string[];
  source?: ResearchTextSourceKey;
  user_id?: string;
  module_type?: string;
  date_from?: string;
  date_to?: string;
  limit?: ResearchExportLimit;
  confirm_high_risk?: boolean;
  confirm_raw_text?: boolean;
  confirm_text_export?: boolean;
  format?: ResearchExportFormat;
  missing_value?: ResearchMissingValue;
  audience?: ResearchExportAudience;
  study_batch?: string;
  research_ethics_purpose?: string;
}

export interface ResearchExportResult {
  blob: Blob;
  filename: string;
  text: string;
  rowCount: number;
  format: ResearchExportFormat;
  requestUrl: string;
  rows?: Array<Record<string, unknown>>;
  codebookCount?: number;
}

export type StaffAccountRole = "parent" | "researcher" | "supervisor" | "admin";
export type GrantableStaffRole = "researcher" | "supervisor" | "parent";

export interface StaffAccountItem {
  id: string;
  nickname: string;
  role: StaffAccountRole | string;
  wechat_account: boolean;
  grantable: boolean;
  created_at?: string | null;
  last_login_at?: string | null;
}

export interface StaffAccountsPage {
  items: StaffAccountItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface ListStaffAccountsParams {
  q?: string;
  role?: StaffAccountRole | "";
  limit?: number;
  offset?: number;
}

export interface ChangeStaffRoleResult {
  account: StaffAccountItem;
  changed: boolean;
}

export function formatResearchSyncError(error: unknown, fallback: string): string {
  if (error instanceof DomainApiError) {
    return error.requestId ? `${error.message}（请求编号：${error.requestId}）` : error.message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export async function getGroupInsights(
  windowDays: GroupInsightsWindow = 90,
): Promise<GroupInsightsPayload> {
  const query = new URLSearchParams({ window_days: String(windowDays) });
  return requestDomainJson<GroupInsightsPayload>(
    `/api/research/group-insights?${query.toString()}`,
    {
      method: "GET",
      fallbackMessage: "群体趋势洞察暂时无法读取，请稍后重试。",
    },
  );
}

export async function listAssessmentCatalog(
): Promise<ResearchAssessmentCatalogItem[]> {
  const payload = await requestDomainJson<{ items?: ResearchAssessmentCatalogItem[] }>(
    "/api/research/assessment-catalog",
    {
      method: "GET",
      fallbackMessage: "可发放量表目录暂时无法读取。",
    },
  );
  return Array.isArray(payload.items) ? payload.items : [];
}

export async function getParticipantAssessmentDetail(
  userId: string,
  resultId: string,
): Promise<ParticipantAssessmentDetail> {
  const safeUserId = encodeURIComponent(userId.trim());
  const safeResultId = encodeURIComponent(resultId.trim());
  return requestDomainJson<ParticipantAssessmentDetail>(
    `/api/research/participants/${safeUserId}/assessments/${safeResultId}`,
    {
      method: "GET",
      fallbackMessage: "该次测评逐题明细暂时无法读取。",
    },
  );
}

export async function listParticipantAssessmentInvitations(
  userId: string,
): Promise<AssessmentInvitationItem[]> {
  const safeUserId = encodeURIComponent(userId.trim());
  const payload = await requestDomainJson<{ items?: AssessmentInvitationItem[] }>(
    `/api/research/participants/${safeUserId}/assessment-invitations`,
    {
      method: "GET",
      fallbackMessage: "量表邀请记录暂时无法读取。",
    },
  );
  return Array.isArray(payload.items) ? payload.items : [];
}

export async function sendParticipantAssessmentInvitation(
  userId: string,
  worksheetId: string,
): Promise<SentAssessmentInvitation> {
  const safeUserId = encodeURIComponent(userId.trim());
  return requestDomainJson<SentAssessmentInvitation>(
    `/api/research/participants/${safeUserId}/assessment-invitations`,
    {
      method: "POST",
      body: { worksheet_id: worksheetId.trim() },
      fallbackMessage: "发送定向量表邀请失败，请稍后重试。",
    },
  );
}

export async function withdrawParticipantAssessmentInvitation(
  userId: string,
  invitationId: string,
  reason = "",
): Promise<AssessmentInvitationItem> {
  const safeUserId = encodeURIComponent(userId.trim());
  const safeInvitationId = encodeURIComponent(invitationId.trim());
  return requestDomainJson<AssessmentInvitationItem>(
    `/api/research/participants/${safeUserId}/assessment-invitations/${safeInvitationId}/withdraw`,
    {
      method: "POST",
      body: reason.trim() ? { reason: reason.trim() } : {},
      fallbackMessage: "撤回定向量表邀请失败，请稍后重试。",
    },
  );
}

export function buildResearchExportUrl(params: ResearchExportParams): string {
  const query = new URLSearchParams();
  query.set("type", params.type);

  if (params.limit === "all") {
    query.set("limit", "all");
  } else if (typeof params.limit === "number" && Number.isFinite(params.limit) && params.limit > 0) {
    const clamped = Math.min(5000, Math.max(1, Math.floor(params.limit)));
    query.set("limit", String(clamped));
  }
  if (params.format) {
    query.set("format", params.format);
  }
  if (params.missing_value) {
    query.set("missing_value", params.missing_value);
  }
  if (params.audience && params.audience !== "all") {
    query.set("audience", params.audience);
  }
  if (params.study_batch?.trim()) {
    query.set("study_batch", params.study_batch.trim());
  }
  if (params.research_ethics_purpose?.trim()) {
    query.set("research_ethics_purpose", params.research_ethics_purpose.trim().slice(0, 300));
  }
  if (params.user_id?.trim()) {
    query.set("user_id", params.user_id.trim());
  }
  if (params.module_type?.trim()) {
    query.set("module_type", params.module_type.trim());
  }
  if (params.date_from?.trim()) {
    query.set("date_from", params.date_from.trim());
  }
  if (params.date_to?.trim()) {
    query.set("date_to", params.date_to.trim());
  }
  if (params.worksheet_id?.trim()) {
    query.set("worksheet_id", params.worksheet_id.trim());
  }
  if (Array.isArray(params.worksheet_ids)) {
    const cleaned = params.worksheet_ids.map((item) => item.trim()).filter(Boolean);
    if (cleaned.length > 0) {
      query.set("worksheet_ids", cleaned.join(","));
    }
  }
  if (params.type === "texts" && params.source) {
    query.set("source", params.source);
  }
  if (params.confirm_high_risk) {
    query.set("confirm_high_risk", "1");
  }
  if (params.confirm_raw_text || params.confirm_text_export) {
    query.set("confirm_raw_text", "1");
  }

  return buildApiUrl(`/api/admin/export?${query.toString()}`);
}

export function parseDelimitedMatrix(text: string, delimiter: "," | "\t" = ","): string[][] {
  const normalized = text.replace(/^\uFEFF/, "");
  if (!normalized.trim()) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    const next = normalized[index + 1];

    if (char === '"' && next === '"' && inQuotes) {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === delimiter && !inQuotes) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(cell);
      if (row.some((value) => value.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

export function parseCsvMatrix(csvText: string): string[][] {
  return parseDelimitedMatrix(csvText, ",");
}

function countDelimitedDataRows(text: string, delimiter: "," | "\t"): number {
  const matrix = parseDelimitedMatrix(text, delimiter);
  if (matrix.length === 0 || (matrix.length === 1 && matrix[0][0] === "empty")) {
    return 0;
  }
  return Math.max(0, matrix.length - 1);
}

function parseFilenameFromDisposition(disposition: string | null, fallbackName: string): string {
  if (!disposition) return fallbackName;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return fallbackName;
    }
  }
  const plainMatch = disposition.match(/filename="?([^";\r\n]+)"?/i);
  return plainMatch?.[1]?.trim() || fallbackName;
}

export async function fetchResearchExport(
  params: ResearchExportParams,
): Promise<ResearchExportResult> {
  const format: ResearchExportFormat = params.format || "csv_bom";
  const requestUrl = buildResearchExportUrl({ ...params, format });
  const token = getToken();
  const headers: Record<string, string> = {
    Accept: "text/csv, text/tab-separated-values, application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  let response: Response;
  try {
    response = await fetch(requestUrl, {
      method: "GET",
      headers,
    });
  } catch {
    throw new DomainApiError(
      "无法连接导出服务，请确认后端已启动且网络畅通。",
      "network_error",
      0,
    );
  }

  const requestId = response.headers.get("X-Request-ID") || "";
  const contentType = response.headers.get("Content-Type") || "";
  const expectsJson = format === "json" || format === "codebook";

  if (!response.ok || (contentType.includes("application/json") && !expectsJson)) {
    const rawText = await response.text();
    let parsed: ApiResponse<unknown> | null = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as ApiResponse<unknown>;
      } catch {
        parsed = null;
      }
    }
    const errObj =
      parsed && !parsed.ok
        ? (parsed.error as { code?: string; message?: string; details?: unknown })
        : undefined;
    const message =
      errObj?.message ||
      (response.status === 401
        ? "请先登录后再执行研究导出。"
        : response.status === 403
          ? "当前账号暂未开通原始数据表导出权限，请联系管理员处理。"
          : response.status === 409
            ? "后端要求完成二次确认后才能继续导出。"
            : "研究数据导出失败，请检查参数后重试。");
    throw new DomainApiError(
      message,
      errObj?.code || `http_${response.status}`,
      response.status,
      parsed?.request_id || requestId,
      errObj?.details,
    );
  }

  const rawText = await response.text();
  const fallbackExt = expectsJson ? "json" : format === "tsv" ? "tsv" : "csv";
  const baseFilename = parseFilenameFromDisposition(
    response.headers.get("Content-Disposition"),
    `safehome_${params.type}.${fallbackExt}`,
  );

  if (expectsJson) {
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    if (parsed && parsed.ok === false) {
      const errObj = parsed.error as { code?: string; message?: string; details?: unknown } | undefined;
      throw new DomainApiError(
        errObj?.message || "研究数据导出失败，请检查参数后重试。",
        errObj?.code || "export_error",
        response.status,
        String(parsed.request_id || requestId),
        errObj?.details,
      );
    }
    const rows = Array.isArray(parsed?.rows) ? (parsed.rows as Array<Record<string, unknown>>) : [];
    const codebook = Array.isArray(parsed?.codebook) ? parsed.codebook : undefined;
    const prettyJson = parsed ? JSON.stringify(parsed, null, 2) : rawText;
    const rowCount = typeof parsed?.count === "number" ? parsed.count : rows.length;
    return {
      blob: new Blob([prettyJson], { type: "application/json; charset=utf-8" }),
      filename: baseFilename.endsWith(".json") ? baseFilename : `${baseFilename.replace(/\.(csv|tsv)$/i, "")}.json`,
      text: prettyJson,
      rowCount,
      format,
      requestUrl,
      rows,
      codebookCount: codebook?.length,
    };
  }

  if (format === "tsv") {
    const tsvWithBom = rawText.startsWith("\uFEFF") ? rawText : `\uFEFF${rawText}`;
    return {
      blob: new Blob([tsvWithBom], { type: "text/tab-separated-values; charset=utf-8" }),
      filename: baseFilename.endsWith(".tsv") ? baseFilename : `${baseFilename.replace(/\.csv$/i, "")}.tsv`,
      text: rawText.replace(/^\uFEFF/, ""),
      rowCount: countDelimitedDataRows(rawText, "\t"),
      format: "tsv",
      requestUrl,
    };
  }

  const csvPayload = format === "csv_bom" ? (rawText.startsWith("\uFEFF") ? rawText : `\uFEFF${rawText}`) : rawText.replace(/^\uFEFF/, "");
  return {
    blob: new Blob([csvPayload], { type: "text/csv; charset=utf-8" }),
    filename: baseFilename,
    text: rawText.replace(/^\uFEFF/, ""),
    rowCount: countDelimitedDataRows(rawText, ","),
    format,
    requestUrl,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadResearchExport(
  params: ResearchExportParams,
): Promise<ResearchExportResult> {
  const result = await fetchResearchExport(params);
  triggerBlobDownload(result.blob, result.filename);
  return result;
}

export async function listStaffAccounts(
  params: ListStaffAccountsParams = {},
): Promise<StaffAccountsPage> {
  const query = new URLSearchParams();
  if (params.q?.trim()) {
    query.set("q", params.q.trim());
  }
  if (params.role) {
    query.set("role", params.role);
  }
  if (typeof params.limit === "number" && Number.isFinite(params.limit) && params.limit > 0) {
    query.set("limit", String(Math.min(50, Math.max(1, Math.floor(params.limit)))));
  }
  if (typeof params.offset === "number" && Number.isFinite(params.offset) && params.offset >= 0) {
    query.set("offset", String(Math.floor(params.offset)));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const payload = await requestDomainJson<StaffAccountsPage>(
    `/api/auth/accounts${suffix}`,
    {
      method: "GET",
      fallbackMessage: "工作人员账号列表暂时无法读取（仅总管理账号可查看）。",
    },
  );
  return {
    items: Array.isArray(payload.items) ? payload.items : [],
    total: Number(payload.total || 0),
    limit: Number(payload.limit || 20),
    offset: Number(payload.offset || 0),
  };
}

export async function changeStaffAccountRole(
  userId: string,
  role: GrantableStaffRole,
): Promise<ChangeStaffRoleResult> {
  const safeUserId = encodeURIComponent(userId.trim());
  return requestDomainJson<ChangeStaffRoleResult>(
    `/api/auth/accounts/${safeUserId}/role`,
    {
      method: "POST",
      body: { role },
      fallbackMessage: "变更账号角色失败，请刷新列表后重试。",
    },
  );
}

export const researchSyncApi = {
  getGroupInsights,
  listAssessmentCatalog,
  getParticipantAssessmentDetail,
  listParticipantAssessmentInvitations,
  sendParticipantAssessmentInvitation,
  withdrawParticipantAssessmentInvitation,
  buildResearchExportUrl,
  fetchResearchExport,
  triggerBlobDownload,
  downloadResearchExport,
  listStaffAccounts,
  changeStaffAccountRole,
};
