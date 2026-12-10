// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import { buildApiUrl, createIdempotencyKey, requestDomainJson } from "./httpClient";

export type PosterEdition = "watercolor" | "celadon";

export interface KnowledgeCardDeepRead {
  evidence_plain?: string;
  child_response_guide?: string;
  tonight_micro_step?: string;
}

export interface KnowledgeCardPosterAsset {
  id?: string;
  filename?: string;
  rel_path?: string;
  size_px?: string;
  bytes?: number;
  design_version?: string;
  figma_master?: string;
  sha256?: string;
}

export interface KnowledgeCardItem {
  id: string;
  scene: string;
  category?: string;
  title: string;
  body: string;
  hand_note?: string;
  evidence_note?: string;
  source_refs?: string[];
  source_type?: string;
  source_label?: string;
  authority_source?: string;
  common_misconception?: string;
  key_points?: string[];
  deep_read?: KnowledgeCardDeepRead;
  poster_asset?: KnowledgeCardPosterAsset;
  next_id?: string;
  next_title?: string;
  status?: string;
}

export interface CompanionStoryItem {
  id: string;
  scene: string;
  tag?: string;
  title: string;
  read_time?: string;
  source_type?: "real" | "literature" | "ai" | "example" | string;
  is_example?: boolean;
  source_label?: string;
  summary?: string;
  situation?: string;
  usual_response?: string;
  supportive_response?: string;
  insight?: string;
  next_id?: string;
  next_title?: string;
  status?: string;
}

export interface ContentLibraryResponse {
  boundary_notice: string;
  knowledge_cards: KnowledgeCardItem[];
  stories: CompanionStoryItem[];
}

export interface PhraseReplyGuide {
  trigger: string;
  reply: string;
}

export interface PhraseSceneMeta {
  scene: string;
  heading?: string;
  action_tip?: string;
  reply_guides?: PhraseReplyGuide[];
  phrase_count?: number;
  swap_count?: number;
  voice_count?: number;
}

export interface PhraseItem {
  id: string;
  scene: string;
  group?: string;
  text: string;
  card_ids?: string[];
  source_refs?: string[];
}

export interface PhraseSwapItem {
  id: string;
  scene: string;
  raw_phrase: string;
  child_reaction: string;
  better_phrase: string;
  card_ids?: string[];
  source_refs?: string[];
}

export interface ParentVoiceItem {
  id: string;
  scene: string;
  source_kind?: string;
  source_label?: string;
  quote: string;
  context?: string;
  card_ids?: string[];
  source_refs?: string[];
}

export interface AuthorityRefItem {
  topic: string;
  summary: string;
  source: string;
}

export interface PhraseLibraryResponse {
  version: string;
  updated_at?: string;
  boundary_notice: string;
  voice_disclosure: string;
  scenes: PhraseSceneMeta[];
  phrases: PhraseItem[];
  swaps: PhraseSwapItem[];
  parent_voices: ParentVoiceItem[];
  authority_refs: AuthorityRefItem[];
}

export interface PosterEditionMeta {
  id: PosterEdition | string;
  label: string;
  description?: string;
}

export interface PosterEditionFile {
  filename: string;
  api_path: string;
  size_px?: string;
  bytes?: number;
  sha256?: string;
}

export interface PosterManifestEntry {
  id: string;
  editions?: Partial<Record<PosterEdition, PosterEditionFile>>;
  filename?: string;
  size_px?: string;
  design_version?: string;
}

export interface PosterManifestResponse {
  version: string;
  updated_at?: string;
  design_spec?: string;
  default_edition: PosterEdition | string;
  editions: PosterEditionMeta[];
  count: number;
  overview?: unknown;
  posters: PosterManifestEntry[];
}

export interface ContentNextStepItem {
  id: string;
  type: "card" | "course" | "video" | "article" | "story" | "worksheet" | string;
  title: string;
}

export interface ContentNextStepResponse {
  id: string;
  next: ContentNextStepItem[];
}

export interface CoursePathwayNode {
  id?: string;
  title?: string;
  description?: string;
  course_ids: string[];
}

export interface CoursePathway {
  id: string;
  title: string;
  description?: string;
  nodes: CoursePathwayNode[];
}

export interface CourseSummary {
  id: string;
  title: string;
  course_kind?: "text_guide" | "video_collection" | string;
  theme?: string;
  scene?: string;
  duration_minutes?: number;
  section_count: number;
  section_ids?: string[];
  first_section_title?: string;
  curriculum_node?: string;
  learning_objectives: string[];
  review_status?: string;
  relation_to_cards_or_programs: string[];
  boundary_notice?: string;
}

export interface CourseListResponse {
  version?: string;
  boundary_notice?: string;
  pathways: CoursePathway[];
  items: CourseSummary[];
  preview_mode?: boolean;
  pending_review_count?: number;
}

export interface CoursePathwaysResponse {
  version?: string;
  boundary_notice?: string;
  items: CoursePathway[];
}

export interface CourseVideoMeta {
  explainer_id?: string;
  title?: string;
  duration_seconds?: number;
  orientation?: "landscape" | "portrait" | string;
  playable?: boolean;
  video_url?: string;
  ai_notice?: string;
  worksheet_ids?: string[];
  scale_name?: string;
  scale_code?: string;
}

export interface CourseSection {
  id?: string;
  title: string;
  body?: string;
  free_preview?: boolean;
  key_points?: string[];
  home_practice?: string;
  practice_card_id?: string;
  video?: CourseVideoMeta;
  authority_references?: string[];
}

export interface CourseMisconception {
  statement: string;
  correction: string;
}

export interface CourseKnowledgeCheckOption {
  value: string;
  label: string;
}

export interface CourseKnowledgeCheck {
  id: string;
  prompt: string;
  options: CourseKnowledgeCheckOption[];
  correct_value: string;
  feedback_correct: string;
  feedback_incorrect: string;
}

export interface CourseDetail {
  id: string;
  title: string;
  course_kind?: "text_guide" | "video_collection" | string;
  theme?: string;
  scene?: string;
  duration_minutes?: number;
  enabled?: boolean;
  review_status?: string;
  curriculum_node?: string;
  learning_objectives?: string[];
  core_concept?: string;
  common_misconceptions?: CourseMisconception[];
  worked_example?: string;
  counter_example?: string;
  sections: CourseSection[];
  knowledge_checks?: CourseKnowledgeCheck[];
  relation_to_cards_or_programs?: string[];
  boundary_notice?: string;
}

export interface CourseDetailResponse {
  version?: string;
  course: CourseDetail;
  preview_mode?: boolean;
}

export type CourseProgressStatus = "in_progress" | "completed" | "skipped";
export type TransferTaskStatus = "not_started" | "planned" | "attempted" | "skipped";

export interface CourseProgressData {
  course_id: string;
  course_version?: string;
  status: CourseProgressStatus;
  completed_section_count: number;
  knowledge_check_completed_ids: string[];
  transfer_task_status: TransferTaskStatus;
  linked_card_id?: string | null;
  completion_note?: string;
}

export interface CourseProgressRecord {
  id: string;
  user_id: string;
  source_id: string;
  created_at: string;
  updated_at: string;
  progress: CourseProgressData;
}

export interface CourseProgressListResponse {
  user_id: string;
  items: CourseProgressRecord[];
}

export interface SaveCourseProgressInput {
  status: CourseProgressStatus;
  completed_section_count: number;
  knowledge_check_completed_ids: string[];
  transfer_task_status?: TransferTaskStatus;
  linked_card_id?: string | null;
}

export interface SaveCourseProgressResponse {
  record: CourseProgressRecord;
  progress: CourseProgressData;
}

export interface ProgramSummary {
  id: string;
  title: string;
  summary?: string;
  target_constructs: string[];
  audience?: string;
  theory_source?: string;
  review_status?: string;
  protocol_version?: string;
  preview_only?: boolean;
  showcase_open?: boolean;
  minimum_dose?: string;
  completion_definition?: string;
  boundary_notice?: string;
  session_count: number;
  first_session_title?: string;
  measurement_plan?: {
    status?: string;
    measurement_point_labels?: string[];
    requires_manual_review?: boolean;
  };
}

export interface ProgramListResponse {
  version?: string;
  boundary_notice?: string;
  items: ProgramSummary[];
  availability?: {
    approved_count: number;
    released_count: number;
    pending_review_count: number;
    preview_mode?: boolean;
    showcase_mode?: boolean;
    status: string;
    message: string;
  };
}

export interface ProgramEvidenceItem {
  practice: string;
  finding: string;
  citation: string;
  url?: string;
}

export interface ProgramSession {
  session_no: number;
  title: string;
  objective?: string;
  intro?: string;
  duration_minutes?: number;
  steps?: string[];
  example?: string;
  writing_prompt?: string;
  reflection_questions?: string[];
  closing?: string;
  disclaimer?: string;
  completion_criteria?: string;
  stop_rule?: string;
}

export interface ProgramDetail {
  id: string;
  title: string;
  summary?: string;
  target_constructs?: string[];
  theory_source?: string;
  audience?: string;
  review_status?: string;
  protocol_version?: string;
  showcase_open?: boolean;
  boundary_notice?: string;
  recommended_card_ids?: string[];
  recommendation_sources?: string[];
  evidence_basis?: ProgramEvidenceItem[];
  sessions: ProgramSession[];
  pause_criteria?: string[];
  exit_criteria?: string[];
}

export interface ProgramDetailResponse {
  version?: string;
  program: ProgramDetail;
  preview_mode?: boolean;
}

export type ProgramParticipationStatus = "completed" | "skipped" | "paused" | "withdrawn";

export interface ProgramEntryItem {
  id: string;
  user_id: string;
  source_id: string;
  program_id: string;
  program_title?: string;
  session_no: number;
  answers: Record<string, string>;
  reflection: string;
  participation_status: ProgramParticipationStatus | string;
  distress_before: number | null;
  distress_after: number | null;
  adverse_response: boolean;
  boundary_notice?: string;
  created_at: string;
  updated_at: string;
}

export interface ProgramEntriesResponse {
  items: ProgramEntryItem[];
  count: number;
}

export interface CreateProgramEntryInput {
  session_no: number;
  answers: Record<string, string>;
  reflection: string;
  analysis_consent: boolean;
  distress_before: number | null;
  distress_after: number | null;
  participation_status?: ProgramParticipationStatus;
  recommendation_source?: string;
  adverse_response?: boolean;
}

export interface CreateProgramEntryResponse {
  record: {
    id: string;
    created_at: string;
    updated_at: string;
  };
  protocol_version?: string;
  requires_review: boolean;
  risk_safe_response?: {
    title?: string;
    message?: string;
    support_message?: string;
    next_steps?: string[];
  } | null;
  boundary_notice?: string;
}

export function getPosterImageUrl(edition: PosterEdition, filenameOrId: string): string {
  const clean = String(filenameOrId || "").trim();
  const normalized = clean.toLowerCase().endsWith(".jpg") ? clean : `${clean.toUpperCase()}.jpg`;
  return buildApiUrl(`/api/content-map/posters/${edition}/${encodeURIComponent(normalized)}`);
}

// 将后端 content-map 统一内容编号映射为家长 C 端有效路由（严守 2C 路由边界）。
export function resolveContentRoute(contentId?: string | null): string {
  const raw = String(contentId || "").trim();
  if (!raw || !raw.includes(":")) return "/companion/library";
  const [typeRaw, idRaw] = raw.split(":", 2);
  const type = typeRaw.trim();
  const id = idRaw.trim();
  if (!id) return "/companion/library";
  const encoded = encodeURIComponent(id);
  if (type === "card") return `/companion/training?card_id=${encoded}`;
  if (type === "course") return `/companion/courses?course=${encoded}`;
  if (type === "story") return `/companion/library?tab=stories&id=${encoded}`;
  if (type === "article" || type === "video") return `/companion/library?card=${encoded}`;
  if (type === "worksheet") return `/assessment/play/${encoded}`;
  if (type === "topic") return "/companion/topic";
  return "/companion/library";
}
export async function getContentLibrary(scene?: string): Promise<ContentLibraryResponse> {
  const query = scene && scene !== "全部" ? `?scene=${encodeURIComponent(scene)}` : "";
  return requestDomainJson<ContentLibraryResponse>(`/api/content-map/library${query}`, {
    fallbackMessage: "知识卡与陪伴故事暂时无法读取，请稍后重试。",
  });
}

export async function getPhraseLibrary(scene?: string): Promise<PhraseLibraryResponse> {
  const query = scene && scene !== "全部" ? `?scene=${encodeURIComponent(scene)}` : "";
  return requestDomainJson<PhraseLibraryResponse>(`/api/content-map/phrases${query}`, {
    fallbackMessage: "说法速查库暂时无法读取，请稍后重试。",
  });
}

export async function getPosterManifest(): Promise<PosterManifestResponse> {
  return requestDomainJson<PosterManifestResponse>("/api/content-map/posters", {
    fallbackMessage: "双风格知识卡海报清单暂时无法读取。",
    fallbackOn404: {
      version: "",
      default_edition: "watercolor",
      editions: [
        { id: "watercolor", label: "博物学手账水彩" },
        { id: "celadon", label: "青瓷叠层书页" },
      ],
      count: 0,
      posters: [],
    },
  });
}

export async function getNextStep(
  id: string,
  riskLevel?: string,
): Promise<ContentNextStepResponse> {
  const search = new URLSearchParams({ id });
  if (riskLevel) search.set("risk_level", riskLevel);
  return requestDomainJson<ContentNextStepResponse>(`/api/content-map/next-step?${search.toString()}`, {
    fallbackMessage: "暂时未能加载下一步建议。",
    fallbackOn404: { id, next: [] },
  });
}

export async function listCourses(): Promise<CourseListResponse> {
  return requestDomainJson<CourseListResponse>("/api/courses", {
    fallbackMessage: "主题短课列表暂时无法读取。",
  });
}

export async function listCoursePathways(): Promise<CoursePathwaysResponse> {
  return requestDomainJson<CoursePathwaysResponse>("/api/courses/pathways", {
    fallbackMessage: "课程学习路径暂时无法读取。",
    fallbackOn404: { items: [] },
  });
}

export async function getCourseDetail(courseId: string): Promise<CourseDetailResponse> {
  return requestDomainJson<CourseDetailResponse>(`/api/courses/${encodeURIComponent(courseId)}`, {
    fallbackMessage: "课程详情暂时无法读取。",
  });
}

export async function listCourseProgress(): Promise<CourseProgressListResponse> {
  return requestDomainJson<CourseProgressListResponse>("/api/courses/progress", {
    fallbackMessage: "课程阅读进度暂时无法读取。",
  });
}

export async function saveCourseProgress(
  courseId: string,
  body: SaveCourseProgressInput,
): Promise<SaveCourseProgressResponse> {
  return requestDomainJson<SaveCourseProgressResponse>(
    `/api/courses/${encodeURIComponent(courseId)}/progress`,
    {
      method: "POST",
      body,
      idempotencyKey: createIdempotencyKey("course-progress"),
      fallbackMessage: "保存课程进度失败，请稍后重试。",
    },
  );
}

export async function listPrograms(): Promise<ProgramListResponse> {
  return requestDomainJson<ProgramListResponse>("/api/programs", {
    fallbackMessage: "引导书写项目列表暂时无法读取。",
  });
}

export async function getProgramDetail(programId: string): Promise<ProgramDetailResponse> {
  return requestDomainJson<ProgramDetailResponse>(`/api/programs/${encodeURIComponent(programId)}`, {
    fallbackMessage: "引导书写项目详情暂时无法读取。",
  });
}

export async function listProgramEntries(programId: string): Promise<ProgramEntriesResponse> {
  return requestDomainJson<ProgramEntriesResponse>(
    `/api/programs/${encodeURIComponent(programId)}/entries`,
    {
      fallbackMessage: "书写历史记录暂时无法读取。",
    },
  );
}

export async function createProgramEntry(
  programId: string,
  body: CreateProgramEntryInput,
): Promise<CreateProgramEntryResponse> {
  return requestDomainJson<CreateProgramEntryResponse>(
    `/api/programs/${encodeURIComponent(programId)}/entries`,
    {
      method: "POST",
      body,
      idempotencyKey: createIdempotencyKey("program-entry"),
      fallbackMessage: "提交书写记录失败，请稍后重试。",
    },
  );
}

export interface ScaleExplainerGuide {
  measures?: string;
  does_not_measure?: string;
  how_to_use?: string;
}

export interface ScaleExplainerVideoUrls {
  landscape?: string;
  portrait?: string;
}

export interface ScaleExplainerItem {
  id: string;
  stage?: number;
  scale_code?: string;
  scale_name: string;
  worksheet_ids?: string[];
  title: string;
  display_title?: string;
  duration_sec?: number;
  shot_count?: number;
  pre_test_guide?: ScaleExplainerGuide;
  video_urls?: ScaleExplainerVideoUrls;
  has_playable_video?: boolean;
  related_cards?: string[];
  recommended_training_cards?: string[];
  requires_crisis_intercept?: boolean;
  status?: string;
}

export interface ScaleExplainersResponse {
  version?: string;
  updated_at?: string;
  boundary_notice?: string;
  count: number;
  explainers: ScaleExplainerItem[];
}

export function resolveExplainerVideoUrl(
  explainer: Pick<ScaleExplainerItem, "id" | "video_urls"> | string,
  orientation: "landscape" | "portrait" = "landscape",
): string {
  if (typeof explainer === "string") {
    const cleanId = explainer.trim().toUpperCase();
    return buildApiUrl(
      `/api/content-map/scale-explainers/${encodeURIComponent(cleanId)}/video?orientation=${orientation}`,
    );
  }
  const rawUrl =
    orientation === "portrait"
      ? explainer.video_urls?.portrait || explainer.video_urls?.landscape
      : explainer.video_urls?.landscape || explainer.video_urls?.portrait;
  if (rawUrl) return buildApiUrl(rawUrl);
  const cleanId = String(explainer.id || "").trim().toUpperCase();
  return buildApiUrl(
    `/api/content-map/scale-explainers/${encodeURIComponent(cleanId)}/video?orientation=${orientation}`,
  );
}

export function resolveCourseSectionVideoUrl(video?: CourseVideoMeta | null): string {
  if (!video || !video.playable || !video.video_url) return "";
  return buildApiUrl(video.video_url);
}

export async function getScaleExplainers(worksheetId?: string): Promise<ScaleExplainersResponse> {
  const query = worksheetId ? `?worksheet_id=${encodeURIComponent(worksheetId)}` : "";
  return requestDomainJson<ScaleExplainersResponse>(`/api/content-map/scale-explainers${query}`, {
    fallbackMessage: "说明短片清单暂时无法读取。",
    fallbackOn404: { count: 0, explainers: [] },
  });
}

export interface WritingFeedbackInput {
  text: string;
  scene?: string;
  scene_cluster?: string;
  mood_score?: number;
  context?: string | Record<string, unknown>;
}

export interface WritingQualityCheck {
  needs_gentle_followup: boolean;
  status: string;
  reason: string;
  effective_char_count: number;
  gentle_followup: string;
}

export interface WritingSafetyGuidance {
  title: string;
  message: string;
  hotlines?: Array<{ name: string; number: string }>;
  immediate_steps?: string[];
}

export interface WritingRiskAssessment {
  risk_tier?: "low" | "medium" | "high" | string;
  risk_level?: string;
  risk_subtype?: string | null;
  needs_confirmation?: boolean;
  safe_response?: string;
  hotlines_ordered?: Array<{ official_name?: string; name?: string; number: string }>;
}

export interface WritingFeedbackResponse {
  scene: string;
  mood_score?: number | null;
  crisis_intercept: boolean;
  risk_level?: string;
  risk_assessment?: WritingRiskAssessment | null;
  safety_guidance?: WritingSafetyGuidance | null;
  quality_check: WritingQualityCheck;
  response: {
    mirror: string;
    pattern: string;
    micro_step: string;
  };
  mirror: string;
  pattern: string;
  micro_step: string;
  recommended_card_ids?: string[];
  suggested_phrase?: {
    scene?: string;
    phrase_id?: string | null;
    text?: string;
    action_tip?: string;
  } | null;
  boundary_notice?: string;
  source?: "backend" | "local_fallback";
}

const LOCAL_CRISIS_RE = /(不想活|自杀|轻生|结束生命|伤害自己|掐死|打死孩子|失控想打|跳楼)/;
const LOCAL_VAGUE_RE =
  /^(很烦|好烦|烦死了|生气|很生气|焦虑|累|好累|难受|不好|崩溃|没事|还行|不知道|一般|嗯|好|可以)[。！!,.，\s]*$/;

export function buildLocalWritingFeedback(input: WritingFeedbackInput): WritingFeedbackResponse {
  const text = String(input.text || "").trim();
  const scene = String(input.scene || "日常陪伴").trim() || "日常陪伴";
  const cleaned = text.replace(/[\s，。！？、；：“”"'‘’（）()【】[\]《》…—\-~!?.,;:/\\|]+/g, "");
  const charCount = cleaned.length;

  if (LOCAL_CRISIS_RE.test(text)) {
    const mirror = "看到你写下的这些话，能感受到此刻的压力已经非常沉重，甚至让人快要扛不住。";
    const pattern = "当出现可能伤害自己、孩子或他人的紧绷信号时，此刻最重要的不是继续写练习，而是立刻护住安全。";
    const microStep = "先暂停记录，立刻退开一步到安全空间，联系可信任的家人搭把手，或拨打全国心理援助热线（紧急情况请拨打 120 / 110）。";
    return {
      scene,
      mood_score: input.mood_score ?? null,
      crisis_intercept: true,
      safety_guidance: {
        title: "此刻先暂停记录，安全放在第一位",
        message: "感受到此刻压力已经接近临界，请先确保你和孩子都在安全空间，立刻联系身边可信任的人或专业支持。",
        immediate_steps: [
          "把手机放稳，暂时离开当前冲突房间，确保你和孩子都在安全位置。",
          "联系身边可信任的家人或朋友搭把手，或前往「紧急求助」拨打官方援助热线（12356 / 120 / 110 / 12338）。",
        ],
      },
      quality_check: {
        needs_gentle_followup: false,
        status: "crisis_intercept",
        reason: "crisis_intercept",
        effective_char_count: charCount,
        gentle_followup: "",
      },
      response: { mirror, pattern, micro_step: microStep },
      mirror,
      pattern,
      micro_step: microStep,
      boundary_notice: "本工具仅作情绪觉察与日常支持参考，不替代专业危机干预或医疗急救。",
      source: "local_fallback",
    };
  }

  const isTooShort = charCount < 12;
  const isVague = LOCAL_VAGUE_RE.test(text);
  const needsFollowup = isTooShort || isVague;
  const excerpt = text.length > 24 ? `${text.slice(0, 24)}…` : text;
  const mirror = `你停下来写下了“${excerpt}”，愿意把这阵子心里发紧的片段放到纸面上，本身就是实在的自我照顾。`;
  const pattern =
    /完美|不合格|又没|搞砸|自责|吼|骂/.test(text)
      ? "把一次具体的疲惫或急躁，自动放大成对整个人价值的否定，是高标准背后最消耗电量的模式。"
      : `在「${scene}」这类高负荷时刻，身体往往抢在理性之前绷紧；先看见这个瞬间，就已经拉开了一点缓冲空间。`;
  const microStep =
    "先不用急着把整件事彻底改好：喝一口温水、把肩膀放沉两厘米，今晚只试一句更温和的开场就够了。";

  return {
    scene,
    mood_score: input.mood_score ?? null,
    crisis_intercept: false,
    safety_guidance: null,
    quality_check: {
      needs_gentle_followup: needsFollowup,
      status: needsFollowup ? "gentle_followup" : "specific_enough",
      reason: isTooShort && isVague ? "short_and_vague" : isTooShort ? "too_short" : isVague ? "vague_emotion_only" : "concrete_record",
      effective_char_count: charCount,
      gentle_followup: needsFollowup
        ? "你写下的感受很真实。如果方便，可以补一句具体发生在哪件小事、或心里最紧的那一句吗？补上后回应会更贴合你，也可以先这样看回应。"
        : "",
    },
    response: { mirror, pattern, micro_step: microStep },
    mirror,
    pattern,
    micro_step: microStep,
    boundary_notice: "本回应仅作自我观察与日常沟通参考，不构成心理诊断。",
    source: "local_fallback",
  };
}

export async function requestWritingFeedback(
  input: WritingFeedbackInput,
): Promise<WritingFeedbackResponse> {
  try {
    const data = await requestDomainJson<WritingFeedbackResponse>("/api/content-map/writing-feedback", {
      method: "POST",
      body: input,
      fallbackMessage: "即时回应暂时使用本机规则生成。",
    });
    return {
      ...data,
      mirror: data.mirror || data.response?.mirror || "",
      pattern: data.pattern || data.response?.pattern || "",
      micro_step: data.micro_step || data.response?.micro_step || "",
      response: {
        mirror: data.response?.mirror || data.mirror || "",
        pattern: data.response?.pattern || data.pattern || "",
        micro_step: data.response?.micro_step || data.micro_step || "",
      },
      source: "backend",
    };
  } catch {
    return buildLocalWritingFeedback(input);
  }
}

export const contentLibraryApi = {
  getPosterImageUrl,
  resolveContentRoute,
  resolveExplainerVideoUrl,
  resolveCourseSectionVideoUrl,
  getContentLibrary,
  getPhraseLibrary,
  getPosterManifest,
  getScaleExplainers,
  requestWritingFeedback,
  buildLocalWritingFeedback,
  getNextStep,
  listCourses,
  listCoursePathways,
  getCourseDetail,
  listCourseProgress,
  saveCourseProgress,
  listPrograms,
  getProgramDetail,
  listProgramEntries,
  createProgramEntry,
};
