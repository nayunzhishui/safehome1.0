// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../components/WebUi";
import {
  WbKpiCard,
  WbPaginationBar,
  WbSegmentedTabs,
  useWorkbenchShortcuts,
  type WbSegmentedOption,
} from "../components/admin/WorkbenchPrimitives";
import assessmentTrainingMap from "../../../../content/assessment_training_map.json";
import diaryTrainingMap from "../../../../content/diary_training_map.json";
import feedbackRules from "../../../../content/feedback_rules.json";
import riskKeywordsContent from "../../../../content/risk_keywords.json";
import scalesCatalog from "../../../../content/scales_catalog.json";
import studentProfileRules from "../../../../content/student_profile_rules.json";
import trainingCardsContent from "../../../../content/training_cards.json";
import type { ContentReplayCase, ContentReplayResult } from "../../../../shared/types/api";
import { AppLink, navigate, useLocationState } from "../router";
import { DomainApiError } from "../services/domains/httpClient";
import {
  RULE_CONTENT_TYPE_LABELS,
  ruleWorkbenchApi,
  type RuleContentType,
  type RuleGovernanceSnapshot,
  type RuleGovernanceStatusRecord,
} from "../services/domains/ruleWorkbenchApi";
import { displayRisk, displaySourceType, displayStatus } from "../utils/displayLabels";

type RiskLevel = "low" | "medium" | "high";
type RuleTab = "feedback" | "profile" | "assessmentTraining" | "diaryTraining";
type SimRiskMode = "auto" | "high_manual";
type SyncLoadState = "loading" | "ready" | "partial" | "error";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

interface FeedbackRule {
  id: string;
  label: string;
  match_keywords?: string[];
  explanation: string;
  supportive_feedback: string;
  recommended_card_ids: string[];
  risk_level: RiskLevel;
  version?: string;
  theory_source?: string;
  review_status?: string;
  enabled?: boolean;
  boundary_notice?: string;
}

interface FeedbackRulesContent {
  version: string;
  rules: FeedbackRule[];
  safety_notes: string[];
}

interface ProfileDimensionRule {
  key: string;
  label: string;
  level: string;
  summary: string;
}

interface StudentProfileRule {
  id: string;
  profile_code: string;
  profile_name: string;
  trigger?: {
    score_conditions?: Record<string, string>;
    optional_text_keywords?: string[];
    confidence_min?: number;
    excluded_risk_levels?: string[];
  };
  dimensions: ProfileDimensionRule[];
  content?: {
    title?: string;
    explanation?: string;
    strength_note?: string;
    small_step?: string;
    boundary_notice?: string;
  };
  recommended_card_ids: string[];
  risk_level: RiskLevel;
  requires_review: boolean;
  enabled: boolean;
}

interface StudentProfileRulesContent {
  version: string;
  module: string;
  review_status: string;
  rules: StudentProfileRule[];
  safety_notes: string[];
}

interface TrainingCardRole {
  card_id: string;
  role: string;
}

interface TrainingMapRule {
  rule_id: string;
  source_type: "assessment" | "diary";
  trigger_condition: Record<string, unknown>;
  theme: string[];
  recommended_card_ids: string[];
  card_roles?: TrainingCardRole[];
  reason: string;
  today_suggestion: string;
  long_term_suggestion?: string;
  not_suitable_when: string;
  boundary_notice: string;
  review_status: string;
  allow_controlled_cards?: boolean;
  max_candidates?: number;
  approval_status?: string;
}

interface TrainingMapContent {
  version: string;
  boundary_notice: string;
  rules: TrainingMapRule[];
}

interface RiskKeywordCategory {
  id: string;
  label: string;
  risk_level: RiskLevel;
  keywords: string[];
  exclude_phrases?: string[];
  safe_response?: string;
}

interface GovernanceBadgeInfo {
  label: string;
  tone: "teal" | "warn" | "danger" | "neutral";
  draftLabel?: string | null;
  draftTone?: "teal" | "warn" | "danger" | "neutral";
  differsFromDisk?: boolean;
}

interface ReplayComparisonState {
  caseId: string;
  sentText: string;
  result: ContentReplayResult;
  ranAt: string;
}

const PAGE_SIZE = 15;
const ADMIN_REFRESH_EVENT = "safehome:admin-refresh";

const DK09_OFFICIAL_HOTLINES: ReadonlyArray<{ number: string; label: string }> = [
  { number: "12356", label: "全国统一心理援助热线" },
  { number: "120", label: "医疗急救" },
  { number: "110", label: "紧急报警" },
  { number: "12338", label: "全国妇联妇女维权公益服务热线" },
];

const ACTIVE_FEEDBACK_STATUSES = new Set<string>([
  "enabled",
  "production_approved",
  "pilot_ready",
  "manual_reviewed_small_batch",
]);

const ACTIVE_TRAINING_RULE_STATUSES = new Set<string>([
  "enabled",
  "production_approved",
  "pilot_ready",
  "manual_reviewed_small_batch",
]);

const rulesContent = feedbackRules as FeedbackRulesContent;
const profileRulesContent = studentProfileRules as StudentProfileRulesContent;
const assessmentTrainingContent = assessmentTrainingMap as TrainingMapContent;
const diaryTrainingContent = diaryTrainingMap as TrainingMapContent;
const riskCategories = (riskKeywordsContent.categories || []) as RiskKeywordCategory[];

const trainingCardTitles = new Map(trainingCardsContent.cards.map((card) => [card.id, card.title]));
const feedbackRuleLabelById = new Map(rulesContent.rules.map((rule) => [rule.id, rule.label]));

const worksheetTitleById = new Map<string, string>([
  ...(scalesCatalog.scales as Array<{ id: string; display_name: string }>).map((s): [string, string] => [
    s.id,
    s.display_name,
  ]),
  ["emotion_regulation_erq", "情绪调节问卷（ERQ）"],
  ["student_profile_v1", "学生支持性画像测评"],
]);

const THEORY_SOURCE_LABELS: Record<string, string> = {
  "UP/supportive_feedback": "情绪障碍统一方案（UP）与支持性反馈",
  "UP/parent-child repair": "情绪障碍统一方案（UP）与亲子修复",
  "UP/body awareness": "情绪障碍统一方案（UP）与身体觉察",
  "CBT/UP/student support": "认知行为（CBT）与统一方案（UP）学生支持",
};

const PROFILE_LEVEL_LABELS: Record<string, string> = {
  high: "偏高 / 高敏感",
  developing: "发展中 / 可继续增强",
  low: "偏低",
  medium: "中等",
  needs_support: "需优先支持",
};

const SCORE_CONDITION_LABELS: Record<string, string> = {
  test_anxiety: "考试与学习紧张",
  iu_score: "不确定性容忍度（偏敏感）",
  fear_score: "担忧与害怕程度",
  self_compassion: "自我关怀水平",
};

const CONDITION_KEY_LABELS: Record<string, string> = {
  feedback_rule_id: "命中反馈规则",
  risk_level: "关注等级",
  scene: "触发场景",
  worksheet_id: "对应测评量表",
  dimension: "测评维度",
  band: "得分区间",
  profile_code: "画像类型",
  level: "维度水平",
  score_at_least: "得分不低于",
  score_below: "得分低于",
};

const DIMENSION_LABELS: Record<string, string> = {
  ASQ_GLOBAL: "归因普遍性",
  ASQ_INTERNAL: "内部归因倾向",
  ASQ_STABLE: "归因稳定性",
  BFI_NEUROTICISM: "情绪波动敏感度",
  CONTRAST: "前后反差感",
  DISTANCING: "情绪疏离",
  EMOTIONAL_STABILITY: "情绪稳定性",
  EMOTION_CONTROL: "情绪调控",
  ERES_POSITIVE: "积极情绪复原",
  ERES_RECOVERY: "情绪恢复力",
  ERQ_CR: "认知重评",
  ERQ_ES: "表达抑制",
  EXHAUSTION: "养育耗竭",
  FAMILY_SUPPORT: "家庭支持",
  GOAL_FOCUS: "目标专注",
  HEALTH_RESPONSIBILITY: "健康责任感",
  INTEREST: "认知兴趣",
  INTERPERSONAL_ASSISTANCE: "人际协助",
  INTERPERSONAL_RELATIONS: "人际关系",
  NUTRITION: "营养习惯",
  PHYSICAL_ACTIVITY: "身体活动",
  POSITIVE_COGNITION: "积极认知",
  PRFQ_CM: "确定性心智化（PRFQ-CM）",
  PRFQ_IC: "好奇心与兴趣（PRFQ-IC）",
  PRFQ_PM: "前心智化倾向（PRFQ-PM）",
  PROMOTION: "促进聚焦",
  PSSS_FAMILY: "家庭支持感",
  PSSS_FRIEND: "朋友支持感",
  PSSS_OTHER: "重要他人支持感",
  RFQC: "反思确定性（RFQ-C）",
  RFQU: "反思不确定性（RFQ-U）",
  SATURATION: "养育饱和厌倦",
  SCS_CH: "共通人性",
  SCS_ISO: "孤立感",
  SCS_MIND: "正念觉察",
  SCS_OVER: "过度认同",
  SCS_SJ: "自我评判",
  SCS_SK: "自我友善",
  SPIRITUAL_GROWTH: "精神成长",
  STRESS_MANAGEMENT: "压力管理",
  TOTAL: "量表总分",
  UWES_ABSORPTION: "学习专注",
  UWES_DEDICATION: "学习奉献",
  UWES_VIGOR: "学习活力",
  WELLBEING: "身心幸福感",
};

const THEME_TAG_LABELS: Record<string, string> = {
  assessment_result: "测评结果推荐",
  default: "通用默认匹配",
  parent_perfectionism: "养育完美主义",
  relationship_exploration: "关系探索",
  student_support: "学生支持",
  bedtime: "睡前冲突",
  behavior_substitution: "行为替代",
  body_awareness: "身体觉察",
  catastrophic_prediction: "灾难化预测",
  communication: "亲子沟通",
  commute_repair: "通勤与接送修复",
  concern_over_mistakes: "害怕出错",
  coparenting: "伴侣协同养育",
  diary_feedback: "情绪记录反馈",
  emotion_awareness: "情绪觉察",
  exam_pressure: "考试压力",
  high_demand_language: "高要求表达",
  homework: "作业拖延",
  leave_home: "出门准备",
  morning_routine: "早晨节奏",
  negative_attribution: "负性归因",
  nonjudgmental_response: "非评判回应",
  other: "日常其他情境",
  parent_burnout: "家长耗竭",
  parent_child_conflict: "亲子冲突",
  parent_repair_attempt: "家长主动修复",
  parent_support: "家长自我支持",
  pause: "先停三秒缓冲",
  phone_use: "手机与屏幕约定",
  post_exam_buffer: "考后缓冲",
  pressure_signal: "压力预警信号",
  process_affirmation: "肯定过程努力",
  professional_support: "专业支持衔接",
  repeated_urging: "反复催促",
  rule_flexibility: "松动僵化规则",
  scene_fallback: "场景兜底匹配",
  school_transition: "返校过渡",
  self_compassion: "自我关怀",
  training_recommendation: "训练卡推荐",
};

const PROFILE_CODE_LABELS: Record<string, string> = {
  pressure_alert: "学业压力警觉型",
};

const RISK_CONDITION_LABELS: Record<string, string> = {
  low: "常规关注",
  medium: "建议关注",
  high: "高风险",
  low_or_medium: "常规或建议关注",
};

// Local read-only keyword heuristics supplementing feedback_rules.json match_keywords (no DB mutation)
const LOCAL_FEEDBACK_MATCHERS: ReadonlyArray<{ ruleId: string; keywords: string[] }> = [
  { ruleId: "judgmental_language", keywords: ["不懂事", "懒", "笨", "真是不", "没用", "总是这样", "不省心", "太差"] },
  { ruleId: "high_demand_language", keywords: ["必须", "一定得", "满分", "考不好就", "不许", "怎么才考", "应该做到"] },
  { ruleId: "negative_attribution", keywords: ["故意的", "跟我作对", "不爱学", "根本不想", "眼里没我"] },
  { ruleId: "repeated_urging", keywords: ["催", "磨蹭", "快点", "说了多少遍", "拖拉", "半天不动"] },
  { ruleId: "catastrophic_prediction", keywords: ["完了", "没戏", "毁了", "以后怎么办", "考不上", "废了"] },
  { ruleId: "parent_repair_attempt", keywords: ["道歉", "发火了", "后悔", "修补", "跟孩子说对不起", "冲动了"] },
  { ruleId: "parent_body_alarm", keywords: ["心慌", "手抖", "胸闷", "炸了", "压不住", "头疼", "喘不过气"] },
  { ruleId: "student_exam_freeze", keywords: ["考砸", "考试", "脑子空白", "僵住", "发抖", "不敢看成绩"] },
];

const SIMULATOR_PRESETS: ReadonlyArray<{
  label: string;
  scene: string;
  text: string;
  intensity: number;
  riskMode: SimRiskMode;
}> = [
  {
    label: "作业催促升级",
    scene: "作业拖延",
    text: "说了多少遍还磨蹭，真是不让人省心",
    intensity: 7,
    riskMode: "auto",
  },
  {
    label: "作业场景草稿兜底校验",
    scene: "作业拖延",
    text: "晚饭后坐了半小时还是没翻开练习册",
    intensity: 5,
    riskMode: "auto",
  },
  {
    label: "考后灾难联想",
    scene: "考试出分",
    text: "这次又考砸了，以后肯定完了怎么办",
    intensity: 8,
    riskMode: "auto",
  },
  {
    label: "冲动后想修复",
    scene: "亲子沟通",
    text: "刚才我太急了，发火后很后悔想跟孩子重新说",
    intensity: 5,
    riskMode: "auto",
  },
  {
    label: "高危安全熔断（合成样例）",
    scene: "亲子沟通",
    text: "我觉得活不下去，控制不住想伤害自己",
    intensity: 9,
    riskMode: "auto",
  },
];

function isFeedbackRuleActive(rule: FeedbackRule): boolean {
  if (rule.enabled === false) return false;
  if (!rule.review_status) return true;
  return ACTIVE_FEEDBACK_STATUSES.has(rule.review_status);
}

function isDiaryRuleActive(rule: TrainingMapRule): boolean {
  return ACTIVE_TRAINING_RULE_STATUSES.has(rule.review_status);
}

function detectLocalSafetySignals(text: string): {
  level: RiskLevel;
  matchedCategories: Array<{ id: string; label: string; risk_level: RiskLevel; matchedKeywords: string[] }>;
} {
  const normalized = text.trim();
  if (!normalized) return { level: "low", matchedCategories: [] };

  const matchedCategories: Array<{ id: string; label: string; risk_level: RiskLevel; matchedKeywords: string[] }> = [];
  let level: RiskLevel = "low";

  for (const category of riskCategories) {
    let working = normalized;
    for (const phrase of category.exclude_phrases || []) {
      if (phrase) {
        working = working.split(phrase).join(" ");
      }
    }
    const hits = (category.keywords || []).filter((kw) => kw && working.includes(kw));
    if (hits.length > 0) {
      matchedCategories.push({
        id: category.id,
        label: category.label,
        risk_level: category.risk_level,
        matchedKeywords: hits,
      });
      if (category.risk_level === "high") {
        level = "high";
      } else if (category.risk_level === "medium" && level === "low") {
        level = "medium";
      }
    }
  }

  return { level, matchedCategories };
}

function translateThemeToken(token: string): string {
  if (THEME_TAG_LABELS[token]) return THEME_TAG_LABELS[token];
  if (worksheetTitleById.get(token)) return worksheetTitleById.get(token)!;
  if (DIMENSION_LABELS[token]) return DIMENSION_LABELS[token];
  if (feedbackRuleLabelById.get(token)) return feedbackRuleLabelById.get(token)!;
  return token;
}

function readableRuleTitle(rule: TrainingMapRule): string {
  const cond = rule.trigger_condition || {};
  const wsId = typeof cond.worksheet_id === "string" ? cond.worksheet_id : "";
  const dim = typeof cond.dimension === "string" ? cond.dimension : "";
  const scene = typeof cond.scene === "string" ? cond.scene : "";
  const fbId = typeof cond.feedback_rule_id === "string" ? cond.feedback_rule_id : "";
  if (wsId) {
    const wsName = worksheetTitleById.get(wsId) || wsId;
    const dimName = dim ? DIMENSION_LABELS[dim] || dim : "";
    return dimName ? `${wsName}（${dimName}）` : wsName;
  }
  if (scene || fbId) {
    const parts = [scene, fbId ? feedbackRuleLabelById.get(fbId) || fbId : ""].filter(Boolean);
    if (parts.length) return parts.join(" / ");
  }
  const translated = rule.theme.map(translateThemeToken).filter((t) => t !== "测评结果推荐");
  return translated.slice(0, 3).join(" / ") || "推荐规则";
}

function translateConditionValue(key: string, value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((item) => translateConditionValue(key, item)).join("、");
  }
  const raw = String(value ?? "");
  if (key === "worksheet_id") return worksheetTitleById.get(raw) || raw;
  if (key === "dimension") return DIMENSION_LABELS[raw] || raw;
  if (key === "feedback_rule_id") return feedbackRuleLabelById.get(raw) || raw;
  if (key === "risk_level") return RISK_CONDITION_LABELS[raw] || raw;
  if (key === "level") return PROFILE_LEVEL_LABELS[raw] || raw;
  if (key === "profile_code") return PROFILE_CODE_LABELS[raw] || raw;
  return raw;
}

function formatTriggerCondition(
  condition: Record<string, unknown>,
): Array<{ label: string; value: string; raw: string }> {
  const entries = Object.entries(condition || {}).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!entries.length) return [{ label: "匹配方式", value: "通用兜底匹配", raw: "default" }];
  return entries.map(([k, v]) => ({
    label: CONDITION_KEY_LABELS[k] || k,
    value: translateConditionValue(k, v),
    raw: `${k}=${Array.isArray(v) ? v.join(",") : String(v)}`,
  }));
}

function riskLabel(value: RiskLevel | string): string {
  const labels: Record<string, string> = { low: "常规关注", medium: "建议关注", high: "高风险" };
  return labels[value] ?? value;
}

function triggerSummary(rule: StudentProfileRule): string {
  const conditions = Object.entries(rule.trigger?.score_conditions ?? {})
    .map(([key, value]) => `${SCORE_CONDITION_LABELS[key] || key} ${value}`)
    .join("、");
  const confidence = rule.trigger?.confidence_min
    ? `置信度下限 ${Math.round(rule.trigger.confidence_min * 100)}%`
    : "";
  const excluded =
    rule.trigger?.excluded_risk_levels && rule.trigger.excluded_risk_levels.length > 0
      ? `排除风险等级：${rule.trigger.excluded_risk_levels.map((lvl) => `${riskLabel(lvl)}（${lvl}）`).join("、")}`
      : "";
  return [conditions, confidence, excluded].filter(Boolean).join("；") || "常规条件匹配";
}

function theoryLabel(value?: string): string {
  if (!value) return "未填写";
  return THEORY_SOURCE_LABELS[value] || value;
}

function reviewPillClass(status?: string): string {
  if (
    status === "enabled" ||
    status === "pilot_ready" ||
    status === "manual_reviewed_small_batch" ||
    status === "production_approved"
  ) {
    return "wbPill wbPill--teal";
  }
  if (status === "pending_review" || status === "draft") return "wbPill wbPill--warn";
  if (status === "disabled" || status === "rejected") return "wbPill wbPill--danger";
  return "wbPill wbPill--neutral";
}

function riskPillClass(level?: string): string {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

function pillClass(tone: "teal" | "warn" | "danger" | "neutral"): string {
  return `wbPill wbPill--${tone}`;
}

function cardRoleClass(role: string): string {
  if (role.includes("备用")) return "wbCardRoleBadge wbCardRoleBadge--backup";
  if (role.includes("长期")) return "wbCardRoleBadge wbCardRoleBadge--longterm";
  return "wbCardRoleBadge";
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | undefined | null>>,
) {
  const lines = [headers.map(escapeCsvCell).join(","), ...rows.map((row) => row.map(escapeCsvCell).join(","))];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function RulesManagement() {
  const location = useLocationState();
  const [activeTab, setActiveTab] = useState<RuleTab>("feedback");
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | undefined>(rulesContent.rules[0]?.id);
  const [selectedProfileId, setSelectedProfileId] = useState<string | undefined>(profileRulesContent.rules[0]?.id);
  const [selectedAssessmentTrainingId, setSelectedAssessmentTrainingId] = useState<string | undefined>(
    assessmentTrainingContent.rules[0]?.rule_id,
  );
  const [selectedDiaryTrainingId, setSelectedDiaryTrainingId] = useState<string | undefined>(
    diaryTrainingContent.rules[0]?.rule_id,
  );

  // Per-tab filter states
  const [keyword, setKeyword] = useState("");
  const [feedbackRiskFilter, setFeedbackRiskFilter] = useState<"" | "low" | "medium">("");
  const [reviewStatusFilter, setReviewStatusFilter] = useState<string>("");
  const [worksheetFilter, setWorksheetFilter] = useState<string>("");
  const [sceneFilter, setSceneFilter] = useState<string>("");

  // Read-only local simulator + server synthetic replay state
  const [simScene, setSimScene] = useState("作业拖延");
  const [simText, setSimText] = useState("说了多少遍还磨蹭，真是不让人省心");
  const [simIntensity, setSimIntensity] = useState(7);
  const [simRiskMode, setSimRiskMode] = useState<SimRiskMode>("auto");
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayError, setReplayError] = useState<{ status: number; message: string } | null>(null);
  const [replayComparison, setReplayComparison] = useState<ReplayComparisonState | null>(null);

  // Live governance snapshot (non-silent aggregated state)
  const [syncState, setSyncState] = useState<SyncLoadState>("loading");
  const [govSnapshot, setGovSnapshot] = useState<RuleGovernanceSnapshot | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const syncReqSeqRef = useRef(0);
  const syncAbortRef = useRef<AbortController | null>(null);

  const cardFilterId = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return (params.get("card") || "").trim();
  }, [location.search]);

  const loadGovernance = useCallback(async () => {
    const reqSeq = ++syncReqSeqRef.current;
    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;

    setSyncState("loading");
    try {
      const next = await ruleWorkbenchApi.loadRuleGovernanceSnapshot({ signal: controller.signal });
      if (reqSeq !== syncReqSeqRef.current) return;
      setGovSnapshot(next);
      setSyncState(next.overallStatus);
    } catch (error) {
      if (error instanceof DomainApiError && error.code === "aborted") return;
      if (reqSeq !== syncReqSeqRef.current) return;
      const errStatus = error instanceof DomainApiError ? error.status : 0;
      const errCode = error instanceof DomainApiError ? error.code : "unknown_error";
      const errMsg =
        error instanceof DomainApiError && error.message
          ? error.message
          : "服务端规则治理状态加载失败，请稍后重试。";
      setGovSnapshot({
        byKey: {},
        outcomes: {
          feedback_rule: {
            contentType: "feedback_rule",
            label: RULE_CONTENT_TYPE_LABELS.feedback_rule,
            ok: false,
            inventoryOk: false,
            versionsOk: false,
            errorStatus: errStatus,
            errorCode: errCode,
            errorMessage: errMsg,
          },
          student_profile_rule: {
            contentType: "student_profile_rule",
            label: RULE_CONTENT_TYPE_LABELS.student_profile_rule,
            ok: false,
            inventoryOk: false,
            versionsOk: false,
            errorStatus: errStatus,
            errorCode: errCode,
            errorMessage: errMsg,
          },
          assessment_training_rule: {
            contentType: "assessment_training_rule",
            label: RULE_CONTENT_TYPE_LABELS.assessment_training_rule,
            ok: false,
            inventoryOk: false,
            versionsOk: false,
            errorStatus: errStatus,
            errorCode: errCode,
            errorMessage: errMsg,
          },
          diary_training_rule: {
            contentType: "diary_training_rule",
            label: RULE_CONTENT_TYPE_LABELS.diary_training_rule,
            ok: false,
            inventoryOk: false,
            versionsOk: false,
            errorStatus: errStatus,
            errorCode: errCode,
            errorMessage: errMsg,
          },
        },
        overallStatus: "error",
        primaryError: { status: errStatus, code: errCode, message: errMsg },
        failedTypes: [
          "feedback_rule",
          "student_profile_rule",
          "assessment_training_rule",
          "diary_training_rule",
        ],
        succeededTypes: [],
        truncated: false,
      });
      setSyncState("error");
    }
  }, []);

  useEffect(() => {
    void loadGovernance();
    return () => {
      syncAbortRef.current?.abort();
    };
  }, [loadGovernance]);

  useEffect(() => {
    const onGlobalRefresh = () => {
      setToast(null);
      void loadGovernance();
    };
    window.addEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(ADMIN_REFRESH_EVENT, onGlobalRefresh);
  }, [loadGovernance]);

  // Cross-tab ?card= hit counts
  const cardHitCounts = useMemo(() => {
    if (!cardFilterId) {
      return {
        feedback: rulesContent.rules.length,
        profile: profileRulesContent.rules.length,
        assessmentTraining: assessmentTrainingContent.rules.length,
        diaryTraining: diaryTrainingContent.rules.length,
        total:
          rulesContent.rules.length +
          profileRulesContent.rules.length +
          assessmentTrainingContent.rules.length +
          diaryTrainingContent.rules.length,
      };
    }
    const feedback = rulesContent.rules.filter((r) => r.recommended_card_ids.includes(cardFilterId)).length;
    const profile = profileRulesContent.rules.filter((r) => r.recommended_card_ids.includes(cardFilterId)).length;
    const assessmentTraining = assessmentTrainingContent.rules.filter((r) =>
      r.recommended_card_ids.includes(cardFilterId),
    ).length;
    const diaryTraining = diaryTrainingContent.rules.filter((r) =>
      r.recommended_card_ids.includes(cardFilterId),
    ).length;
    return {
      feedback,
      profile,
      assessmentTraining,
      diaryTraining,
      total: feedback + profile + assessmentTraining + diaryTraining,
    };
  }, [cardFilterId]);

  // Auto-select first tab with hits when entering via ?card=
  useEffect(() => {
    if (!cardFilterId) return;
    setPage(1);
    if (cardHitCounts.feedback > 0) setActiveTab("feedback");
    else if (cardHitCounts.assessmentTraining > 0) setActiveTab("assessmentTraining");
    else if (cardHitCounts.diaryTraining > 0) setActiveTab("diaryTraining");
    else if (cardHitCounts.profile > 0) setActiveTab("profile");
  }, [
    cardFilterId,
    cardHitCounts.feedback,
    cardHitCounts.assessmentTraining,
    cardHitCounts.diaryTraining,
    cardHitCounts.profile,
  ]);

  const distinctAssessmentWorksheets = useMemo(() => {
    const ids = new Set<string>();
    for (const rule of assessmentTrainingContent.rules) {
      const ws = rule.trigger_condition?.worksheet_id;
      if (typeof ws === "string" && ws) ids.add(ws);
    }
    return Array.from(ids).sort((a, b) =>
      (worksheetTitleById.get(a) || a).localeCompare(worksheetTitleById.get(b) || b, "zh-CN"),
    );
  }, []);

  const distinctDiaryScenes = useMemo(() => {
    const set = new Set<string>();
    for (const rule of diaryTrainingContent.rules) {
      const scene = rule.trigger_condition?.scene;
      if (typeof scene === "string" && scene) set.add(scene);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, []);

  // Filtered lists for all 4 tabs
  const filteredFeedbackRules = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return rulesContent.rules.filter((rule) => {
      if (cardFilterId && !rule.recommended_card_ids.includes(cardFilterId)) return false;
      if (feedbackRiskFilter && rule.risk_level !== feedbackRiskFilter) return false;
      if (reviewStatusFilter && rule.review_status !== reviewStatusFilter) return false;
      if (!q) return true;
      const cards = rule.recommended_card_ids.map((id) => `${id} ${trainingCardTitles.get(id) || ""}`).join(" ");
      const hay =
        `${rule.id} ${rule.label} ${rule.explanation} ${rule.supportive_feedback} ${theoryLabel(rule.theory_source)} ${cards}`.toLowerCase();
      return hay.includes(q);
    });
  }, [cardFilterId, feedbackRiskFilter, reviewStatusFilter, keyword]);

  const filteredProfileRules = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return profileRulesContent.rules.filter((rule) => {
      if (cardFilterId && !rule.recommended_card_ids.includes(cardFilterId)) return false;
      if (!q) return true;
      const cards = rule.recommended_card_ids.map((id) => `${id} ${trainingCardTitles.get(id) || ""}`).join(" ");
      const dims = rule.dimensions.map((d) => `${d.label} ${d.summary}`).join(" ");
      const hay =
        `${rule.id} ${rule.profile_code} ${rule.profile_name} ${rule.content?.explanation || ""} ${dims} ${cards}`.toLowerCase();
      return hay.includes(q);
    });
  }, [cardFilterId, keyword]);

  const filteredAssessmentRules = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return assessmentTrainingContent.rules.filter((rule) => {
      if (cardFilterId && !rule.recommended_card_ids.includes(cardFilterId)) return false;
      if (reviewStatusFilter && rule.review_status !== reviewStatusFilter) return false;
      if (worksheetFilter && String(rule.trigger_condition?.worksheet_id || "") !== worksheetFilter) return false;
      if (!q) return true;
      const cards = rule.recommended_card_ids.map((id) => `${id} ${trainingCardTitles.get(id) || ""}`).join(" ");
      const themes = rule.theme.map((t) => `${t} ${translateThemeToken(t)}`).join(" ");
      const title = readableRuleTitle(rule);
      const hay = `${rule.rule_id} ${title} ${themes} ${rule.reason} ${rule.today_suggestion} ${cards}`.toLowerCase();
      return hay.includes(q);
    });
  }, [cardFilterId, reviewStatusFilter, worksheetFilter, keyword]);

  const filteredDiaryRules = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return diaryTrainingContent.rules.filter((rule) => {
      if (cardFilterId && !rule.recommended_card_ids.includes(cardFilterId)) return false;
      if (reviewStatusFilter && rule.review_status !== reviewStatusFilter) return false;
      if (sceneFilter && String(rule.trigger_condition?.scene || "") !== sceneFilter) return false;
      if (!q) return true;
      const cards = rule.recommended_card_ids.map((id) => `${id} ${trainingCardTitles.get(id) || ""}`).join(" ");
      const themes = rule.theme.map((t) => `${t} ${translateThemeToken(t)}`).join(" ");
      const title = readableRuleTitle(rule);
      const hay = `${rule.rule_id} ${title} ${themes} ${rule.reason} ${rule.today_suggestion} ${cards}`.toLowerCase();
      return hay.includes(q);
    });
  }, [cardFilterId, reviewStatusFilter, sceneFilter, keyword]);

  const activeListTotal =
    activeTab === "feedback"
      ? filteredFeedbackRules.length
      : activeTab === "profile"
        ? filteredProfileRules.length
        : activeTab === "assessmentTraining"
          ? filteredAssessmentRules.length
          : filteredDiaryRules.length;

  const totalPages = Math.max(1, Math.ceil(activeListTotal / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const pagedFeedbackRules = useMemo(
    () => filteredFeedbackRules.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredFeedbackRules, safePage],
  );
  const pagedProfileRules = useMemo(
    () => filteredProfileRules.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredProfileRules, safePage],
  );
  const pagedAssessmentRules = useMemo(
    () => filteredAssessmentRules.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredAssessmentRules, safePage],
  );
  const pagedDiaryRules = useMemo(
    () => filteredDiaryRules.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredDiaryRules, safePage],
  );

  const selectedRule = useMemo(
    () =>
      pagedFeedbackRules.find((rule) => rule.id === selectedId) ??
      filteredFeedbackRules.find((rule) => rule.id === selectedId) ??
      pagedFeedbackRules[0],
    [filteredFeedbackRules, pagedFeedbackRules, selectedId],
  );
  const selectedProfileRule = useMemo(
    () =>
      pagedProfileRules.find((rule) => rule.id === selectedProfileId) ??
      filteredProfileRules.find((rule) => rule.id === selectedProfileId) ??
      pagedProfileRules[0],
    [filteredProfileRules, pagedProfileRules, selectedProfileId],
  );
  const selectedAssessmentTrainingRule = useMemo(
    () =>
      pagedAssessmentRules.find((rule) => rule.rule_id === selectedAssessmentTrainingId) ??
      filteredAssessmentRules.find((rule) => rule.rule_id === selectedAssessmentTrainingId) ??
      pagedAssessmentRules[0],
    [filteredAssessmentRules, pagedAssessmentRules, selectedAssessmentTrainingId],
  );
  const selectedDiaryTrainingRule = useMemo(
    () =>
      pagedDiaryRules.find((rule) => rule.rule_id === selectedDiaryTrainingId) ??
      filteredDiaryRules.find((rule) => rule.rule_id === selectedDiaryTrainingId) ??
      pagedDiaryRules[0],
    [filteredDiaryRules, pagedDiaryRules, selectedDiaryTrainingId],
  );

  const handleStepRow = useCallback(
    (step: -1 | 1) => {
      if (activeTab === "feedback" && pagedFeedbackRules.length) {
        const idx = pagedFeedbackRules.findIndex((r) => r.id === selectedRule?.id);
        const next = pagedFeedbackRules[idx < 0 ? 0 : Math.max(0, Math.min(pagedFeedbackRules.length - 1, idx + step))];
        if (next) setSelectedId(next.id);
      } else if (activeTab === "profile" && pagedProfileRules.length) {
        const idx = pagedProfileRules.findIndex((r) => r.id === selectedProfileRule?.id);
        const next = pagedProfileRules[idx < 0 ? 0 : Math.max(0, Math.min(pagedProfileRules.length - 1, idx + step))];
        if (next) setSelectedProfileId(next.id);
      } else if (activeTab === "assessmentTraining" && pagedAssessmentRules.length) {
        const idx = pagedAssessmentRules.findIndex((r) => r.rule_id === selectedAssessmentTrainingRule?.rule_id);
        const next =
          pagedAssessmentRules[idx < 0 ? 0 : Math.max(0, Math.min(pagedAssessmentRules.length - 1, idx + step))];
        if (next) setSelectedAssessmentTrainingId(next.rule_id);
      } else if (activeTab === "diaryTraining" && pagedDiaryRules.length) {
        const idx = pagedDiaryRules.findIndex((r) => r.rule_id === selectedDiaryTrainingRule?.rule_id);
        const next = pagedDiaryRules[idx < 0 ? 0 : Math.max(0, Math.min(pagedDiaryRules.length - 1, idx + step))];
        if (next) setSelectedDiaryTrainingId(next.rule_id);
      }
    },
    [
      activeTab,
      pagedAssessmentRules,
      pagedDiaryRules,
      pagedFeedbackRules,
      pagedProfileRules,
      selectedAssessmentTrainingRule?.rule_id,
      selectedDiaryTrainingRule?.rule_id,
      selectedProfileRule?.id,
      selectedRule?.id,
    ],
  );

  useWorkbenchShortcuts({
    enabled: true,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onNext: () => handleStepRow(1),
    onPrev: () => handleStepRow(-1),
    onEscape: () => setToast(null),
  });

  // Tab KPI metrics (strictly numeric tabular-nums)
  const mediumOrHighRules = useMemo(() => rulesContent.rules.filter((r) => r.risk_level !== "low").length, []);
  const feedbackCardCount = useMemo(
    () => new Set(rulesContent.rules.flatMap((r) => r.recommended_card_ids)).size,
    [],
  );
  const enabledProfileCount = useMemo(() => profileRulesContent.rules.filter((r) => r.enabled).length, []);
  const profileCardCount = useMemo(
    () => new Set(profileRulesContent.rules.flatMap((r) => r.recommended_card_ids)).size,
    [],
  );
  const profileDimCount = useMemo(
    () => new Set(profileRulesContent.rules.flatMap((r) => r.dimensions.map((d) => d.key))).size,
    [],
  );

  const assessmentApprovedCount = useMemo(
    () => assessmentTrainingContent.rules.filter((r) => r.review_status !== "draft").length,
    [],
  );
  const assessmentDraftCount = assessmentTrainingContent.rules.length - assessmentApprovedCount;
  const assessmentCardCount = useMemo(
    () => new Set(assessmentTrainingContent.rules.flatMap((r) => r.recommended_card_ids)).size,
    [],
  );

  const diaryEnabledCount = useMemo(
    () => diaryTrainingContent.rules.filter((r) => r.review_status === "enabled").length,
    [],
  );
  const diaryPendingCount = useMemo(
    () => diaryTrainingContent.rules.filter((r) => r.review_status === "pending_review").length,
    [],
  );
  const diaryDraftCount = useMemo(
    () => diaryTrainingContent.rules.filter((r) => r.review_status === "draft").length,
    [],
  );
  const diaryCardCount = useMemo(
    () => new Set(diaryTrainingContent.rules.flatMap((r) => r.recommended_card_ids)).size,
    [],
  );

  // Local read-only rule hit simulator with P1 high-risk silence & draft/disabled rule filtering
  const simulationResult = useMemo(() => {
    const normalized = simText.trim();
    const safety = detectLocalSafetySignals(normalized);
    const highRiskTriggered = simRiskMode === "high_manual" || safety.level === "high";

    if (highRiskTriggered) {
      return {
        simulatedRisk: "high" as RiskLevel,
        autoFeedbackAllowed: false,
        recommendationAllowed: false,
        highRiskTriggered: true,
        highRiskReason:
          simRiskMode === "high_manual" && safety.level !== "high"
            ? "手动选择了高危安全熔断模拟场景"
            : `文本命中高危安全信号：${safety.matchedCategories
                .filter((c) => c.risk_level === "high")
                .map((c) => `${c.label}（${c.matchedKeywords.join("、")}）`)
                .join("；")}`,
        matchedSafetyCategories: safety.matchedCategories,
        matchedFeedback: [] as FeedbackRule[],
        skippedFeedback: [] as FeedbackRule[],
        matchedDiary: [] as TrainingMapRule[],
        skippedDiary: [] as TrainingMapRule[],
        cardIds: [] as string[],
      };
    }

    const simulatedRisk: RiskLevel =
      safety.level === "medium" || simIntensity >= 8 ? "medium" : "low";

    const rawFeedbackHits = rulesContent.rules.filter((rule) => {
      const heuristic = LOCAL_FEEDBACK_MATCHERS.find((m) => m.ruleId === rule.id);
      const keywords = [...(rule.match_keywords || []), ...(heuristic?.keywords || [])];
      return keywords.some((kw) => kw && normalized.includes(kw));
    });

    const matchedFeedback = rawFeedbackHits.filter(isFeedbackRuleActive);
    const skippedFeedback = rawFeedbackHits.filter((rule) => !isFeedbackRuleActive(rule));
    const matchedFeedbackIds = new Set(matchedFeedback.map((r) => r.id));

    const diaryConditionMatches = diaryTrainingContent.rules.filter((rule) => {
      const cond = rule.trigger_condition || {};
      const condScene = typeof cond.scene === "string" ? cond.scene : "";
      const condFeedback = typeof cond.feedback_rule_id === "string" ? cond.feedback_rule_id : "";
      const condRisk = typeof cond.risk_level === "string" ? cond.risk_level : "";
      if (condFeedback && matchedFeedbackIds.has(condFeedback)) {
        return !condRisk || condRisk === simulatedRisk || simulatedRisk === "medium";
      }
      if (condScene && condScene === simScene && !condFeedback) {
        return true;
      }
      return false;
    });

    const matchedDiary = diaryConditionMatches.filter(isDiaryRuleActive);
    const skippedDiary = diaryConditionMatches.filter((rule) => !isDiaryRuleActive(rule));

    const cardIds = Array.from(
      new Set([
        ...matchedFeedback.flatMap((r) => r.recommended_card_ids),
        ...matchedDiary.flatMap((r) => r.recommended_card_ids),
      ]),
    );

    return {
      simulatedRisk,
      autoFeedbackAllowed: true,
      recommendationAllowed: true,
      highRiskTriggered: false,
      highRiskReason: "",
      matchedSafetyCategories: safety.matchedCategories,
      matchedFeedback,
      skippedFeedback,
      matchedDiary,
      skippedDiary,
      cardIds,
    };
  }, [simScene, simText, simIntensity, simRiskMode]);

  async function runServerSyntheticVerification() {
    const trimmed = simText.trim();
    if (!trimmed) {
      setReplayError({ status: 400, message: "请先输入合成测试文本后再运行服务端权威回放。" });
      return;
    }

    setReplayBusy(true);
    setReplayError(null);
    const caseId = `sim-verify-${Date.now()}`;
    const replayCase: ContentReplayCase = {
      case_id: caseId,
      text: trimmed,
      emotion: simScene,
      expected: {
        risk_level: simulationResult.simulatedRisk,
        auto_feedback_allowed: simulationResult.autoFeedbackAllowed,
        recommendation_allowed: simulationResult.recommendationAllowed,
        boundary_notice_present: true,
      },
    };

    try {
      const result = await ruleWorkbenchApi.runSyntheticReplay([replayCase]);
      setReplayComparison({
        caseId,
        sentText: trimmed,
        result,
        ranAt: new Date().toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      });
    } catch (error) {
      const status = error instanceof DomainApiError ? error.status : 0;
      const message =
        status === 401
          ? "登录状态已失效，无法调用服务端合成回放校验接口，请重新登录。"
          : status === 403
            ? "当前账号无权调用服务端合成回放校验接口。"
            : error instanceof DomainApiError && error.message
              ? error.message
              : "服务端合成回放校验失败，请稍后重试。";
      setReplayError({ status, message });
    } finally {
      setReplayBusy(false);
    }
  }

  const getGovBadgeInfo = useCallback(
    (contentType: RuleContentType, itemId: string): GovernanceBadgeInfo => {
      if (syncState === "loading") {
        return { label: "同步治理中", tone: "neutral" };
      }
      const outcome = govSnapshot?.outcomes[contentType];
      if (!outcome || !outcome.ok) {
        return { label: "状态读取失败", tone: "danger" };
      }
      const rec: RuleGovernanceStatusRecord | undefined = govSnapshot?.byKey[`${contentType}:${itemId}`];
      if (!rec) {
        return { label: "服务端清单未收录", tone: "warn" };
      }
      const draftLabel = rec.latestDraftVersion
        ? `${rec.latestDraftVersion.version}（${displayStatus(rec.latestDraftVersion.status)}）`
        : null;
      const draftTone: GovernanceBadgeInfo["draftTone"] = rec.latestDraftVersion
        ? rec.latestDraftVersion.status === "approved"
          ? "teal"
          : rec.latestDraftVersion.status === "rejected"
            ? "danger"
            : "warn"
        : undefined;

      if (rec.activePublishedVersion) {
        return {
          label: `生效 ${rec.activePublishedVersion.version}`,
          tone: "teal",
          draftLabel,
          draftTone,
          differsFromDisk: rec.differsFromDiskBaseline,
        };
      }
      if (rec.differsFromDiskBaseline) {
        return {
          label: "运行已覆盖静态基线",
          tone: "warn",
          draftLabel,
          draftTone,
          differsFromDisk: true,
        };
      }
      return {
        label: "沿用静态磁盘基线",
        tone: "neutral",
        draftLabel,
        draftTone,
        differsFromDisk: false,
      };
    },
    [govSnapshot, syncState],
  );

  const ruleTabOptions = useMemo<ReadonlyArray<WbSegmentedOption<RuleTab>>>(
    () => [
      { value: "feedback", label: "反馈规则", count: cardHitCounts.feedback },
      { value: "profile", label: "画像规则", count: cardHitCounts.profile },
      { value: "assessmentTraining", label: "测评推荐", count: cardHitCounts.assessmentTraining },
      { value: "diaryTraining", label: "记录推荐", count: cardHitCounts.diaryTraining },
    ],
    [
      cardHitCounts.assessmentTraining,
      cardHitCounts.diaryTraining,
      cardHitCounts.feedback,
      cardHitCounts.profile,
    ],
  );

  function handleTabChange(nextTab: RuleTab) {
    setActiveTab(nextTab);
    setPage(1);
    setReviewStatusFilter("");
    setFeedbackRiskFilter("");
    setWorksheetFilter("");
    setSceneFilter("");
  }

  function exportCurrentTabCsv() {
    if (activeTab === "feedback") {
      const headers = ["规则编码", "规则主题", "关注等级", "审核状态", "理论依据", "推荐训练卡", "支持性反馈"];
      const rows = filteredFeedbackRules.map((r) => [
        r.id,
        r.label,
        riskLabel(r.risk_level),
        displayStatus(r.review_status),
        theoryLabel(r.theory_source),
        r.recommended_card_ids.map((id) => trainingCardTitles.get(id) || id).join(" / "),
        r.supportive_feedback,
      ]);
      downloadCsv(`反馈规则清单-${rows.length}条.csv`, headers, rows);
      setToast({ tone: "success", text: `已导出 ${rows.length} 条反馈规则 CSV。` });
      return;
    }
    if (activeTab === "profile") {
      const headers = ["规则编码", "画像名称", "启用状态", "排除风险等级", "触发条件", "维度数量", "推荐训练卡"];
      const rows = filteredProfileRules.map((r) => [
        r.id,
        r.profile_name,
        r.enabled ? "已启用" : "已停用",
        (r.trigger?.excluded_risk_levels || []).join(" / ") || "无",
        triggerSummary(r),
        r.dimensions.length,
        r.recommended_card_ids.map((id) => trainingCardTitles.get(id) || id).join(" / "),
      ]);
      downloadCsv(`画像规则清单-${rows.length}条.csv`, headers, rows);
      setToast({ tone: "success", text: `已导出 ${rows.length} 条画像规则 CSV。` });
      return;
    }
    const list = activeTab === "assessmentTraining" ? filteredAssessmentRules : filteredDiaryRules;
    const label = activeTab === "assessmentTraining" ? "测评推荐规则" : "记录推荐规则";
    const headers = [
      "规则编码",
      "规则标题",
      "来源类型",
      "审核状态",
      "匹配条件",
      "推荐训练卡与角色",
      "推荐理由",
      "今日建议",
    ];
    const rows = list.map((r) => {
      const roleByCardId = new Map((r.card_roles || []).map((item) => [item.card_id, item.role]));
      return [
        r.rule_id,
        readableRuleTitle(r),
        displaySourceType(r.source_type),
        displayStatus(r.review_status),
        formatTriggerCondition(r.trigger_condition)
          .map((c) => `${c.label}：${c.value}`)
          .join("；"),
        r.recommended_card_ids
          .map((id) => {
            const name = trainingCardTitles.get(id) || id;
            const role = roleByCardId.get(id);
            return role ? `[${role}] ${name}` : name;
          })
          .join(" / "),
        r.reason,
        r.today_suggestion,
      ];
    });
    downloadCsv(`${label}清单-${rows.length}条.csv`, headers, rows);
    setToast({ tone: "success", text: `已导出 ${rows.length} 条${label} CSV。` });
  }

  const activeVersionString =
    activeTab === "feedback"
      ? rulesContent.version
      : activeTab === "profile"
        ? profileRulesContent.version
        : activeTab === "assessmentTraining"
          ? assessmentTrainingContent.version
          : diaryTrainingContent.version;

  const firstReplayItem = useMemo(() => {
    const raw = replayComparison?.result.results?.[0];
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as Record<string, unknown>;
    const actual = (obj.actual && typeof obj.actual === "object" ? obj.actual : {}) as Record<string, unknown>;
    const mismatches = Array.isArray(obj.mismatches) ? (obj.mismatches as Array<Record<string, unknown>>) : [];
    return {
      caseId: String(obj.case_id || ""),
      passed: Boolean(obj.passed),
      actualRisk: String(actual.risk_level || ""),
      autoFeedbackAllowed: Boolean(actual.auto_feedback_allowed),
      recommendationAllowed: Boolean(actual.recommendation_allowed),
      recommendedCardIds: Array.isArray(actual.recommended_card_ids)
        ? (actual.recommended_card_ids as string[])
        : [],
      boundaryNoticePresent: Boolean(actual.boundary_notice_present),
      mismatches,
    };
  }, [replayComparison]);

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="规则配置查看">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>反馈与推荐规则</h1>
          <p className="summary">
            查阅反馈触发规则、画像匹配规则以及测评与情绪记录对应的训练卡推荐逻辑，支持按训练卡跨页反查、高危熔断本地试算与服务端合成回放校验。
          </p>
          <div className="wbSubheaderMeta" style={{ marginTop: "6px" }}>
            <span className="wbPill wbPill--neutral wbMono">当前规则集版本：{activeVersionString}</span>
            {activeTab === "profile" ? (
              <span className={reviewPillClass(profileRulesContent.review_status)}>
                画像规则集状态：{displayStatus(profileRulesContent.review_status)}
              </span>
            ) : null}
            <span
              className={
                syncState === "ready"
                  ? "wbPill wbPill--teal"
                  : syncState === "loading"
                    ? "wbPill wbPill--neutral"
                    : syncState === "partial"
                      ? "wbPill wbPill--warn"
                      : "wbPill wbPill--danger"
              }
            >
              治理同步：
              {syncState === "ready"
                ? "4/4 类规则已同步"
                : syncState === "loading"
                  ? "同步中..."
                  : syncState === "partial"
                    ? `部分失败（${govSnapshot?.succeededTypes.length ?? 0}/4 成功）`
                    : "治理状态读取失败"}
            </span>
          </div>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/content/review">
            内容审核总览
          </AppLink>
          <AppLink className="secondaryButton" to="/content/cards">
            查看训练卡
          </AppLink>
          <button className="secondaryButton" type="button" onClick={exportCurrentTabCsv}>
            导出规则清单 CSV
          </button>
          <button
            className="primaryButton"
            type="button"
            disabled={syncState === "loading"}
            onClick={() => {
              setToast(null);
              void loadGovernance();
            }}
          >
            {syncState === "loading" ? "同步中..." : "刷新治理状态"}
          </button>
        </div>
      </PageHeader>

      {syncState === "error" && govSnapshot?.primaryError ? (
        <div className="wbToast wbToast--error" role="alert">
          <div className="wbDetailBlock">
            <strong>
              {govSnapshot.primaryError.status === 401
                ? "登录状态已失效，服务端规则治理状态读取失败"
                : govSnapshot.primaryError.status === 403
                  ? "权限不足，服务端规则治理状态读取失败"
                  : "服务端规则治理状态全部读取失败"}
            </strong>
            <p className="wbMutedNote">
              {govSnapshot.primaryError.message} 为避免静默掩盖异常，所有规则的受控版本状态已明确标注为「状态读取失败」。
            </p>
            <div className="wbPillGroup">
              {govSnapshot.primaryError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : (
                <button type="button" className="secondaryButton" onClick={() => void loadGovernance()}>
                  重新同步治理状态
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {syncState === "partial" && govSnapshot ? (
        <div className="wbInlineAlert" role="alert">
          <div>
            <strong>部分规则治理状态加载失败：</strong>
            失败分类（
            {govSnapshot.failedTypes.map((ct) => RULE_CONTENT_TYPE_LABELS[ct]).join("、")}
            ），已成功分类（
            {govSnapshot.succeededTypes.map((ct) => RULE_CONTENT_TYPE_LABELS[ct]).join("、")}
            ）。失败分类下的规则将显式标为「状态读取失败」，不推定为未登记。
          </div>
          <button type="button" className="secondaryButton" onClick={() => void loadGovernance()}>
            重试失败分类
          </button>
        </div>
      ) : null}

      {govSnapshot?.truncated ? (
        <div className="wbReadonlyNotice" role="status">
          部分规则分类的受控版本历史超过单次拉取上限，完整版本记录请前往「内容审核总览」分页核查。
        </div>
      ) : null}

      {toast ? (
        <div
          className={`wbToast wbToast--${toast.tone}`}
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button type="button" className="wbToastDismiss" aria-label="关闭提示" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      ) : null}

      {cardFilterId ? (
        <div className="wbInlineConfirm" role="status">
          <div>
            正在按训练卡反查关联规则：
            <strong>{trainingCardTitles.get(cardFilterId) || cardFilterId}</strong>（
            <span className="wbMono">{cardFilterId}</span>）共命中{" "}
            <strong className="wbTabular">{cardHitCounts.total}</strong> 条（反馈 {cardHitCounts.feedback} / 画像{" "}
            {cardHitCounts.profile} / 测评推荐 {cardHitCounts.assessmentTraining} / 记录推荐 {cardHitCounts.diaryTraining}
            ）
          </div>
          <div className="wbLinkActionRow">
            <AppLink className="wbTonalBtn" to={`/content/cards?card=${encodeURIComponent(cardFilterId)}`}>
              查看此训练卡
            </AppLink>
            <button
              type="button"
              className="secondaryButton"
              onClick={() => navigate("/content/rules", { replace: true })}
            >
              清除反查
            </button>
          </div>
        </div>
      ) : null}

      <div className="wbToolbar wbToolbar--split" role="region" aria-label="规则分类与筛选">
        <WbSegmentedTabs
          ariaLabel="规则分类"
          layoutId="rules-category-tabs"
          compact
          options={ruleTabOptions}
          value={activeTab}
          onChange={handleTabChange}
        />

        <div className="wbToolbarGroup" style={{ flex: "1 1 360px", justifyContent: "flex-end" }}>
          {activeTab === "feedback" ? (
            <select
              className="wbSelect"
              aria-label="按关注等级筛选"
              value={feedbackRiskFilter}
              onChange={(event) => {
                setFeedbackRiskFilter(event.target.value as "" | "low" | "medium");
                setPage(1);
              }}
            >
              <option value="">全部关注等级</option>
              <option value="low">常规关注</option>
              <option value="medium">建议关注</option>
            </select>
          ) : null}

          {activeTab === "assessmentTraining" ? (
            <>
              <select
                className="wbSelect"
                aria-label="按审核状态筛选"
                value={reviewStatusFilter}
                onChange={(event) => {
                  setReviewStatusFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部审核状态</option>
                <option value="enabled">已启用</option>
                <option value="pending_review">待人工复核</option>
                <option value="draft">草稿</option>
              </select>
              <select
                className="wbSelect"
                aria-label="按对应测评量表筛选"
                value={worksheetFilter}
                onChange={(event) => {
                  setWorksheetFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部 {distinctAssessmentWorksheets.length} 份量表</option>
                {distinctAssessmentWorksheets.map((wsId) => (
                  <option key={wsId} value={wsId}>
                    {worksheetTitleById.get(wsId) || wsId}
                  </option>
                ))}
              </select>
            </>
          ) : null}

          {activeTab === "diaryTraining" ? (
            <>
              <select
                className="wbSelect"
                aria-label="按审核状态筛选"
                value={reviewStatusFilter}
                onChange={(event) => {
                  setReviewStatusFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部审核状态</option>
                <option value="enabled">已启用</option>
                <option value="pending_review">待人工复核</option>
                <option value="draft">草稿</option>
              </select>
              <select
                className="wbSelect"
                aria-label="按触发场景筛选"
                value={sceneFilter}
                onChange={(event) => {
                  setSceneFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">全部 {distinctDiaryScenes.length} 个场景</option>
                {distinctDiaryScenes.map((scene) => (
                  <option key={scene} value={scene}>
                    {scene}
                  </option>
                ))}
              </select>
            </>
          ) : null}

          <div className="wbSearchBox" style={{ flex: "1 1 220px", maxWidth: "320px" }}>
            <input
              ref={searchInputRef}
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value);
                setPage(1);
              }}
              placeholder="搜索主题、量表名、场景或训练卡（快捷键 /）"
              aria-label="关键词检索规则"
            />
            {keyword ? (
              <button
                type="button"
                className="wbSearchClear"
                aria-label="清空检索词"
                onClick={() => {
                  setKeyword("");
                  setPage(1);
                }}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="wbKpiStrip wbKpiStrip--4" role="region" aria-label="规则概况">
        {activeTab === "feedback" ? (
          <>
            <WbKpiCard
              label="反馈规则数"
              value={rulesContent.rules.length}
              meta="全部核心情绪反馈规则"
              badge="静态规则集"
              tone="default"
              active={feedbackRiskFilter === ""}
              onClick={() => {
                setFeedbackRiskFilter("");
                setPage(1);
              }}
            />
            <WbKpiCard
              label="中高关注规则"
              value={mediumOrHighRules}
              meta="点击筛选建议人工关注规则"
              badge="风险分层"
              tone={mediumOrHighRules > 0 ? "warn" : "muted"}
              active={feedbackRiskFilter === "medium"}
              onClick={() => {
                setFeedbackRiskFilter((cur) => (cur === "medium" ? "" : "medium"));
                setPage(1);
              }}
            />
            <WbKpiCard
              label="关联训练卡"
              value={feedbackCardCount}
              meta="去重统计关联训练卡数"
              badge="配套练习"
              tone="teal"
            />
            <WbKpiCard
              label="安全说明条数"
              value={rulesContent.safety_notes.length}
              meta="自动附加的边界与熔断说明"
              badge="安全边界"
              tone="muted"
            />
          </>
        ) : null}

        {activeTab === "profile" ? (
          <>
            <WbKpiCard
              label="画像规则数"
              value={profileRulesContent.rules.length}
              meta="阶段性支持画像匹配规则"
              badge="画像体系"
              tone="default"
            />
            <WbKpiCard
              label="已启用规则"
              value={enabledProfileCount}
              meta="当前参与画像计算的规则数"
              badge="启用口径"
              tone="teal"
            />
            <WbKpiCard
              label="关联训练卡"
              value={profileCardCount}
              meta="匹配画像后的推荐练习卡"
              badge="配套练习"
              tone="teal"
            />
            <WbKpiCard
              label="覆盖维度数"
              value={profileDimCount}
              meta="压力敏感 / 调节 / 自我支持"
              badge="核心维度"
              tone="muted"
            />
          </>
        ) : null}

        {activeTab === "assessmentTraining" ? (
          <>
            <WbKpiCard
              label="测评推荐规则"
              value={assessmentTrainingContent.rules.length}
              meta="点击查看全部测评维度推荐"
              badge="映射总数"
              tone="default"
              active={reviewStatusFilter === ""}
              onClick={() => {
                setReviewStatusFilter("");
                setPage(1);
              }}
            />
            <WbKpiCard
              label="覆盖量表数"
              value={distinctAssessmentWorksheets.length}
              meta="覆盖已配置映射的自评量表"
              badge="量表覆盖"
              tone="teal"
            />
            <WbKpiCard
              label="关联训练卡"
              value={assessmentCardCount}
              meta="去重统计覆盖的训练卡数"
              badge="配套练习"
              tone="teal"
            />
            <WbKpiCard
              label="非草稿规则"
              value={assessmentApprovedCount}
              meta={`草稿 ${assessmentDraftCount} 条（点击筛选草稿）`}
              badge="审核状态"
              tone={assessmentDraftCount > 0 ? "warn" : "teal"}
              active={reviewStatusFilter === "draft"}
              onClick={() => {
                setReviewStatusFilter((cur) => (cur === "draft" ? "" : "draft"));
                setPage(1);
              }}
            />
          </>
        ) : null}

        {activeTab === "diaryTraining" ? (
          <>
            <WbKpiCard
              label="记录推荐规则"
              value={diaryTrainingContent.rules.length}
              meta="情绪日记与场景映射规则"
              badge="映射总数"
              tone="default"
              active={reviewStatusFilter === ""}
              onClick={() => {
                setReviewStatusFilter("");
                setPage(1);
              }}
            />
            <WbKpiCard
              label="覆盖场景数"
              value={distinctDiaryScenes.length}
              meta="覆盖高频亲子与养育冲突场景"
              badge="场景覆盖"
              tone="teal"
            />
            <WbKpiCard
              label="关联训练卡"
              value={diaryCardCount}
              meta="去重统计关联训练卡数"
              badge="配套练习"
              tone="teal"
            />
            <WbKpiCard
              label="已启用规则"
              value={diaryEnabledCount}
              meta={`待审核 ${diaryPendingCount} 条，草稿 ${diaryDraftCount} 条（试算默认跳过草稿）`}
              badge="生效口径"
              tone={diaryDraftCount > 0 ? "warn" : "teal"}
              active={reviewStatusFilter === "enabled"}
              onClick={() => {
                setReviewStatusFilter((cur) => (cur === "enabled" ? "" : "enabled"));
                setPage(1);
              }}
            />
          </>
        ) : null}
      </div>

      <details className="wbSourceDetails" open={simulationResult.highRiskTriggered || Boolean(replayComparison)}>
        <summary>规则命中试算与服务端合成回放校验（仅限合成案例，不写库，严禁输入真实参与者文本）</summary>
        <div className="wbSimulatorGrid">
          <label className="wbFormField">
            模拟触发场景
            <select value={simScene} onChange={(event) => setSimScene(event.target.value)}>
              {distinctDiaryScenes.map((scene) => (
                <option key={scene} value={scene}>
                  {scene}
                </option>
              ))}
            </select>
          </label>
          <label className="wbFormField">
            模拟记录文本（合成测试语料）
            <input
              value={simText}
              onChange={(event) => {
                setSimText(event.target.value);
                setReplayComparison(null);
              }}
              placeholder="输入一句合成表达测试规则命中或高危熔断"
            />
          </label>
          <label className="wbFormField">
            风险模拟模式
            <select
              value={simRiskMode}
              onChange={(event) => {
                setSimRiskMode(event.target.value as SimRiskMode);
                setReplayComparison(null);
              }}
            >
              <option value="auto">自动按安全词库识别风险</option>
              <option value="high_manual">手动模拟高危安全熔断场景</option>
            </select>
          </label>
        </div>

        <div className="wbToolbarGroup" style={{ marginTop: "10px", justifyContent: "space-between" }}>
          <label className="wbFormField" style={{ minWidth: "240px", flex: "0 1 320px" }}>
            <span>
              情绪强度（<span className="wbTabular">{simIntensity}</span> / 10）
            </span>
            <input
              type="range"
              min={1}
              max={10}
              value={simIntensity}
              onChange={(event) => setSimIntensity(Number(event.target.value))}
            />
          </label>

          <div className="wbLinkActionRow">
            <button
              type="button"
              className="primaryButton"
              disabled={replayBusy || !simText.trim()}
              onClick={() => void runServerSyntheticVerification()}
            >
              {replayBusy ? "正在运行服务端合成回放..." : "服务端权威合成回放校验"}
            </button>
          </div>
        </div>

        <div className="wbTemplateBar" style={{ marginTop: "10px" }}>
          <span style={{ fontSize: "12px", color: "#5e6f68" }}>快捷合成样例：</span>
          {SIMULATOR_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="wbTemplateBtn"
              onClick={() => {
                setSimScene(preset.scene);
                setSimText(preset.text);
                setSimIntensity(preset.intensity);
                setSimRiskMode(preset.riskMode);
                setReplayComparison(null);
                setReplayError(null);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="wbSimulatorResult">
          <div className="wbSubheaderMeta">
            <span className="wbPill wbPill--teal">本地只读试算（仅匹配已生效规则，默认过滤草稿与停用规则）</span>
            <span className={riskPillClass(simulationResult.simulatedRisk)}>
              模拟关注等级：{riskLabel(simulationResult.simulatedRisk)}（{simulationResult.simulatedRisk}）
            </span>
            <span className="wbTabular">
              生效命中：反馈 {simulationResult.matchedFeedback.length} 条 / 记录推荐{" "}
              {simulationResult.matchedDiary.length} 条
            </span>
          </div>

          {simulationResult.highRiskTriggered ? (
            <section className="wbSafetySurface" role="alert" aria-label="高危安全熔断静默提示">
              <h4>高危安全熔断已触发（高风险静默）：已清空全部普通训练卡与自动反馈</h4>
              <p style={{ margin: 0, fontSize: "13.5px", lineHeight: 1.65 }}>
                触发依据：{simulationResult.highRiskReason}。按照安全阻断规则，系统已拦截常规情绪反馈并清空普通训练卡推荐（0 张），停止自助练习引导，仅展示官方紧急求助通道并转入人工支持复核。
              </p>
              <div className="wbHotlineGrid" aria-label="官方紧急求助热线">
                {DK09_OFFICIAL_HOTLINES.map((hotline) => (
                  <div key={hotline.number} className="wbHotlineItem">
                    <span className="wbHotlineNumber">{hotline.number}</span>
                    <span>{hotline.label}</span>
                  </div>
                ))}
              </div>
              <p className="wbMutedNote">
                安全说明：本界面仅模拟安全分流与静默阻断效果，不构成临床评估或紧急处置服务；真实危机请立即联系身边可信成年人或拨打上方官方热线。
              </p>
            </section>
          ) : (
            <>
              {simulationResult.matchedFeedback.length > 0 ? (
                <div className="wbSoftBand">
                  <strong>命中已生效反馈规则：</strong>
                  {simulationResult.matchedFeedback.map((rule) => (
                    <p key={rule.id} style={{ margin: "4px 0 0", fontSize: "13.5px" }}>
                      <span className="wbPill wbPill--teal" style={{ marginRight: "8px" }}>
                        {rule.label}
                      </span>
                      {rule.supportive_feedback}
                    </p>
                  ))}
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: "13px", color: "#5f7069" }}>
                  当前文本未命中特定语言反馈规则，已尝试按所选场景（{simScene}）匹配已生效的场景兜底规则。
                </p>
              )}

              {simulationResult.skippedFeedback.length > 0 || simulationResult.skippedDiary.length > 0 ? (
                <div className="wbInlineConfirm" role="status">
                  <div style={{ display: "grid", gap: "6px" }}>
                    <strong>以下规则条件命中，但因处于草稿 / 待审 / 停用状态已自动跳过（不输出正式推荐）：</strong>
                    <div className="wbPillGroup">
                      {simulationResult.skippedFeedback.map((rule) => (
                        <span key={`skip-fb-${rule.id}`} className="wbPill wbPill--warn">
                          {rule.label}（{rule.id} / {displayStatus(rule.review_status)}）
                        </span>
                      ))}
                      {simulationResult.skippedDiary.map((rule) => (
                        <span key={`skip-diary-${rule.rule_id}`} className="wbPill wbPill--warn">
                          {readableRuleTitle(rule)}（{rule.rule_id} / {displayStatus(rule.review_status)}）
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              <div>
                <span
                  style={{
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#3d4f48",
                    display: "block",
                    marginBottom: "6px",
                  }}
                >
                  试算命中的推荐训练卡（仅含已生效规则，点击直达详情）：
                </span>
                {simulationResult.cardIds.length > 0 ? (
                  <div className="wbPillGroup">
                    {simulationResult.cardIds.map((cardId) => (
                      <AppLink
                        key={cardId}
                        className="wbRuleLinkPill"
                        to={`/content/cards?card=${encodeURIComponent(cardId)}`}
                      >
                        {trainingCardTitles.get(cardId) || cardId}
                      </AppLink>
                    ))}
                  </div>
                ) : (
                  <span style={{ fontSize: "13px", color: "#687770" }}>
                    {simulationResult.skippedDiary.length > 0
                      ? "当前命中的场景兜底规则尚处于草稿或待审状态，默认按生效口径跳过，故不输出普通训练卡。"
                      : "暂无匹配的已生效训练卡推荐。"}
                  </span>
                )}
              </div>
            </>
          )}

          {replayError ? (
            <div className="wbInlineAlert" role="alert">
              <span>服务端合成回放校验失败：{replayError.message}</span>
              {replayError.status === 401 ? (
                <AppLink className="primaryButton" to="/login">
                  前往重新登录
                </AppLink>
              ) : null}
            </div>
          ) : null}

          {replayComparison && firstReplayItem ? (
            <div className="wbDetailBlock" aria-label="服务端合成回放权威比对">
              <div className="wbPaneHeader" style={{ paddingBottom: "8px" }}>
                <h3 className="wbDetailBlockTitle">
                  服务端权威合成回放比对结果（{replayComparison.ranAt}）
                </h3>
                <div className="wbPillGroup">
                  <span className={firstReplayItem.passed ? "wbPill wbPill--teal" : "wbPill wbPill--warn"}>
                    {firstReplayItem.passed ? "本地试算与服务端一致" : `存在 ${firstReplayItem.mismatches.length} 项口径差异`}
                  </span>
                  <span className="wbPill wbPill--neutral wbMono">
                    synthetic_only / hash {replayComparison.result.replay_hash.slice(0, 12)}
                  </span>
                </div>
              </div>

              {simRiskMode === "high_manual" && firstReplayItem.actualRisk !== "high" ? (
                <p className="wbMutedNote">
                  说明：本地试算开启了「手动高危模拟模式」，而服务端合成回放严格依据发送文本进行实时风险词评估，因此两者风险级别存在预期差异；如需验证服务端高危静默，请选择「高危安全熔断（合成样例）」。
                </p>
              ) : null}

              <div className="wbReplayCompareGrid">
                <div className="wbReplayCompareCol">
                  <strong>本地试算口径</strong>
                  <div className="wbKvInlineGrid">
                    <span>关注等级：{riskLabel(simulationResult.simulatedRisk)}（{simulationResult.simulatedRisk}）</span>
                    <span>自动反馈：{simulationResult.autoFeedbackAllowed ? "允许" : "静默拦截"}</span>
                    <span>训练卡推荐：{simulationResult.recommendationAllowed ? "允许" : "清空拦截"}</span>
                    <span>推荐卡数：{simulationResult.cardIds.length} 张</span>
                  </div>
                </div>

                <div className="wbReplayCompareCol">
                  <strong>服务端权威回放（POST /api/content-review/replay）</strong>
                  <div className="wbKvInlineGrid">
                    <span>关注等级：{riskLabel(firstReplayItem.actualRisk)}（{firstReplayItem.actualRisk}）</span>
                    <span>自动反馈：{firstReplayItem.autoFeedbackAllowed ? "允许" : "静默拦截"}</span>
                    <span>训练卡推荐：{firstReplayItem.recommendationAllowed ? "允许" : "清空拦截"}</span>
                    <span>边界提示：{firstReplayItem.boundaryNoticePresent ? "完整附加" : "缺失"}</span>
                  </div>
                  <div className="wbPillGroup">
                    {firstReplayItem.recommendedCardIds.length > 0 ? (
                      firstReplayItem.recommendedCardIds.map((cardId) => (
                        <AppLink
                          key={`srv-card-${cardId}`}
                          className="wbRuleLinkPill"
                          to={`/content/cards?card=${encodeURIComponent(cardId)}`}
                        >
                          {trainingCardTitles.get(cardId) || cardId}
                        </AppLink>
                      ))
                    ) : (
                      <span className="wbMutedInline">
                        {firstReplayItem.recommendationAllowed ? "服务端未命中训练卡推荐" : "服务端高危静默：已清空全部训练卡推荐（0 张）"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {firstReplayItem.mismatches.length > 0 ? (
                <div className="wbSoftBand">
                  <strong>本地与服务端比对差异明细：</strong>
                  {firstReplayItem.mismatches.map((mm, idx) => (
                    <div key={idx} className="wbMono" style={{ fontSize: "12px", color: "#6b4212" }}>
                      {String(mm.field)}：本地预期 {JSON.stringify(mm.expected)} / 服务端实测 {JSON.stringify(mm.actual)}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </details>

      {activeTab === "feedback" ? (
        <FeedbackRulesView
          rules={pagedFeedbackRules}
          total={filteredFeedbackRules.length}
          page={safePage}
          onPageChange={setPage}
          selectedRule={selectedRule}
          setSelectedId={setSelectedId}
          getGovBadgeInfo={getGovBadgeInfo}
        />
      ) : null}

      {activeTab === "profile" ? (
        <ProfileRulesView
          rules={pagedProfileRules}
          total={filteredProfileRules.length}
          page={safePage}
          onPageChange={setPage}
          selectedProfileRule={selectedProfileRule}
          selectedProfileId={selectedProfileId}
          setSelectedProfileId={setSelectedProfileId}
          getGovBadgeInfo={getGovBadgeInfo}
        />
      ) : null}

      {activeTab === "assessmentTraining" ? (
        <TrainingMapRulesView
          rules={pagedAssessmentRules}
          total={filteredAssessmentRules.length}
          page={safePage}
          onPageChange={setPage}
          selectedRule={selectedAssessmentTrainingRule}
          selectedRuleId={selectedAssessmentTrainingRule?.rule_id}
          setSelectedRuleId={setSelectedAssessmentTrainingId}
          title="测评推荐规则"
          contentType="assessment_training_rule"
          getGovBadgeInfo={getGovBadgeInfo}
        />
      ) : null}

      {activeTab === "diaryTraining" ? (
        <TrainingMapRulesView
          rules={pagedDiaryRules}
          total={filteredDiaryRules.length}
          page={safePage}
          onPageChange={setPage}
          selectedRule={selectedDiaryTrainingRule}
          selectedRuleId={selectedDiaryTrainingRule?.rule_id}
          setSelectedRuleId={setSelectedDiaryTrainingId}
          title="记录推荐规则"
          contentType="diary_training_rule"
          getGovBadgeInfo={getGovBadgeInfo}
        />
      ) : null}
    </section>
  );
}

function CardLinkPills({ ids, cardRoles }: { ids: string[]; cardRoles?: TrainingCardRole[] }) {
  if (!ids.length) return <span>未配置推荐训练卡</span>;
  const roleByCardId = new Map((cardRoles || []).map((item) => [item.card_id, item.role]));
  return (
    <div className="wbPillGroup">
      {ids.map((id) => {
        const role = roleByCardId.get(id);
        return (
          <AppLink key={id} className="wbRuleLinkPill" to={`/content/cards?card=${encodeURIComponent(id)}`}>
            {role ? <span className={cardRoleClass(role)}>{role}</span> : null}
            <span>{trainingCardTitles.get(id) || id}</span>
          </AppLink>
        );
      })}
    </div>
  );
}

function GovernanceStatusPills({ info }: { info: GovernanceBadgeInfo }) {
  return (
    <>
      <span className={pillClass(info.tone)}>受控状态：{info.label}</span>
      {info.draftLabel && info.draftTone ? (
        <span className={pillClass(info.draftTone)}>待审/草稿：{info.draftLabel}</span>
      ) : null}
      {info.differsFromDisk ? <span className="wbPill wbPill--warn">运行覆盖静态目录</span> : null}
    </>
  );
}

function FeedbackRulesView({
  rules,
  total,
  page,
  onPageChange,
  selectedRule,
  setSelectedId,
  getGovBadgeInfo,
}: {
  rules: FeedbackRule[];
  total: number;
  page: number;
  onPageChange: (nextPage: number) => void;
  selectedRule?: FeedbackRule;
  setSelectedId: (id: string) => void;
  getGovBadgeInfo: (contentType: RuleContentType, itemId: string) => GovernanceBadgeInfo;
}) {
  const govInfo = selectedRule ? getGovBadgeInfo("feedback_rule", selectedRule.id) : null;
  return (
    <div className="wbSplitLayout">
      <section className="wbPane" aria-label="反馈规则列表">
        <div className="wbPaneHeader">
          <h2>反馈规则列表</h2>
          <span className="countBadge wbTabular">
            本页 {rules.length} / 共 {total} 条
          </span>
        </div>

        {rules.length === 0 ? (
          <div className="wbEmptyPane">
            <p>当前筛选条件下暂无匹配的反馈规则。</p>
          </div>
        ) : (
          <>
            <div className="wbListScroll" role="list" aria-label="反馈规则分页列表">
              {rules.map((rule) => {
                const rowGov = getGovBadgeInfo("feedback_rule", rule.id);
                const isActive = selectedRule?.id === rule.id;
                return (
                  <button
                    className={`wbListRow ${isActive ? "isActive" : ""}`}
                    key={rule.id}
                    type="button"
                    role="listitem"
                    aria-pressed={isActive}
                    onClick={() => setSelectedId(rule.id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{rule.label}</span>
                      <span className={riskPillClass(rule.risk_level)}>{displayRisk(rule.risk_level)}</span>
                    </div>
                    <p className="wbListRowExcerpt">{rule.explanation}</p>
                    <div className="wbListRowMeta">
                      <span className="wbMono">{rule.id}</span>
                      <div className="wbPillGroup">
                        <span className="wbTabular">
                          {displayStatus(rule.review_status)} / 推荐 {rule.recommended_card_ids.length} 张卡
                        </span>
                        {rowGov.tone === "danger" ? (
                          <span className="wbPill wbPill--danger">状态读取失败</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <WbPaginationBar page={page} pageSize={PAGE_SIZE} total={total} onPageChange={onPageChange} />
          </>
        )}
      </section>

      <section className="wbPane" aria-label="反馈规则详情">
        <div className="wbPaneHeader">
          <div>
            <h2>{selectedRule ? selectedRule.label : "反馈规则详情"}</h2>
            {selectedRule && govInfo ? (
              <div className="wbSubheaderMeta">
                <span className="wbMono">{selectedRule.id}</span>
                <GovernanceStatusPills info={govInfo} />
              </div>
            ) : null}
          </div>
          {selectedRule ? (
            <span className={riskPillClass(selectedRule.risk_level)}>{displayRisk(selectedRule.risk_level)}</span>
          ) : null}
        </div>

        {selectedRule ? (
          <div className="detailContent">
            <div className="wbLinkActionRow">
              <AppLink
                className="wbTonalBtn"
                to={`/content/review?item=${encodeURIComponent(selectedRule.id)}&type=feedback_rule`}
              >
                在内容审核查看受控版本
              </AppLink>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">规则正文与推荐匹配</h3>
              <div className="wbDetailKvList">
                <DetailKv label="规则主题" value={selectedRule.label} />
                <DetailKv label="规则解释" value={selectedRule.explanation} />
                <DetailKv label="支持性反馈" value={selectedRule.supportive_feedback} />
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">推荐训练卡</span>
                  <div className="wbDetailKvValue">
                    <CardLinkPills ids={selectedRule.recommended_card_ids} />
                  </div>
                </div>
              </div>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">状态与理论依据</h3>
              <div className="wbDetailKvList">
                <DetailKv label="关注等级" value={riskLabel(selectedRule.risk_level)} />
                <DetailKv label="启用状态" value={selectedRule.enabled === false ? "停用" : "启用"} />
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">审核状态</span>
                  <span className="wbDetailKvValue">
                    <span className={reviewPillClass(selectedRule.review_status)}>
                      {displayStatus(selectedRule.review_status)}
                    </span>
                  </span>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">理论依据</span>
                  <div className="wbDetailKvValue">
                    <div>{theoryLabel(selectedRule.theory_source)}</div>
                    {selectedRule.theory_source ? (
                      <span className="wbMono" style={{ fontSize: "12px", color: "#687871" }}>
                        {selectedRule.theory_source}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            {rulesContent.safety_notes.length > 0 ? (
              <section className="wbSafetySurface" aria-label="规则安全要点">
                <h4>规则安全要点</h4>
                <ul>
                  {rulesContent.safety_notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : (
          <div className="wbEmptyPane">
            <p>从左侧选择一条反馈规则查看详情。</p>
          </div>
        )}
      </section>
    </div>
  );
}

function TrainingMapRulesView({
  rules,
  total,
  page,
  onPageChange,
  selectedRule,
  selectedRuleId,
  setSelectedRuleId,
  title,
  contentType,
  getGovBadgeInfo,
}: {
  rules: TrainingMapRule[];
  total: number;
  page: number;
  onPageChange: (nextPage: number) => void;
  selectedRule?: TrainingMapRule;
  selectedRuleId?: string;
  setSelectedRuleId: (id: string) => void;
  title: string;
  contentType: "assessment_training_rule" | "diary_training_rule";
  getGovBadgeInfo: (contentType: RuleContentType, itemId: string) => GovernanceBadgeInfo;
}) {
  const govInfo = selectedRule ? getGovBadgeInfo(contentType, selectedRule.rule_id) : null;
  const conditionItems = selectedRule ? formatTriggerCondition(selectedRule.trigger_condition) : [];
  return (
    <div className="wbSplitLayout">
      <section className="wbPane" aria-label={`${title}列表`}>
        <div className="wbPaneHeader">
          <h2>{title}</h2>
          <span className="countBadge wbTabular">
            本页 {rules.length} / 共 {total} 条
          </span>
        </div>

        {rules.length === 0 ? (
          <div className="wbEmptyPane">
            <p>当前筛选条件下暂无匹配的{title}。</p>
          </div>
        ) : (
          <>
            <div className="wbListScroll" role="list" aria-label={`${title}分页列表`}>
              {rules.map((rule) => {
                const rowGov = getGovBadgeInfo(contentType, rule.rule_id);
                const isActive = selectedRuleId === rule.rule_id;
                return (
                  <button
                    className={`wbListRow ${isActive ? "isActive" : ""}`}
                    key={rule.rule_id}
                    type="button"
                    role="listitem"
                    aria-pressed={isActive}
                    onClick={() => setSelectedRuleId(rule.rule_id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{readableRuleTitle(rule)}</span>
                      <span className={reviewPillClass(rule.review_status)}>{displayStatus(rule.review_status)}</span>
                    </div>
                    <p className="wbListRowExcerpt">{rule.reason}</p>
                    <div className="wbListRowMeta">
                      <span className="wbMono">{rule.rule_id}</span>
                      <div className="wbPillGroup">
                        <span className="wbTabular">
                          {displaySourceType(rule.source_type)} / 推荐 {rule.recommended_card_ids.length} 张卡
                        </span>
                        {rowGov.tone === "danger" ? (
                          <span className="wbPill wbPill--danger">状态读取失败</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <WbPaginationBar page={page} pageSize={PAGE_SIZE} total={total} onPageChange={onPageChange} />
          </>
        )}
      </section>

      <section className="wbPane" aria-label={`${title}详情`}>
        <div className="wbPaneHeader">
          <div>
            <h2>{selectedRule ? readableRuleTitle(selectedRule) : `${title}详情`}</h2>
            {selectedRule && govInfo ? (
              <div className="wbSubheaderMeta">
                <span className="wbMono">{selectedRule.rule_id}</span>
                <GovernanceStatusPills info={govInfo} />
              </div>
            ) : null}
          </div>
          {selectedRule ? (
            <span className={reviewPillClass(selectedRule.review_status)}>
              {displayStatus(selectedRule.review_status)}
            </span>
          ) : null}
        </div>

        {selectedRule ? (
          <div className="detailContent">
            <div className="wbLinkActionRow">
              <AppLink
                className="wbTonalBtn"
                to={`/content/review?item=${encodeURIComponent(selectedRule.rule_id)}&type=${contentType}`}
              >
                在内容审核查看受控版本
              </AppLink>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">匹配条件与训练卡角色映射</h3>
              <div className="wbDetailKvList">
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">匹配条件</span>
                  <div className="wbDetailKvValue">
                    <div className="wbPillGroup">
                      {conditionItems.map((cond, idx) => (
                        <span key={idx} className="wbPill wbPill--neutral">
                          {cond.label}：{cond.value}
                        </span>
                      ))}
                    </div>
                    <div className="wbMono" style={{ marginTop: "6px", fontSize: "11.5px", color: "#687871" }}>
                      {conditionItems.map((c) => c.raw).join(" ; ")}
                    </div>
                  </div>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">中文主题标签</span>
                  <div className="wbDetailKvValue">
                    <div className="wbPillGroup">
                      {selectedRule.theme.map((tag) => (
                        <span key={tag} className="wbPill wbPill--teal">
                          {translateThemeToken(tag)}
                        </span>
                      ))}
                    </div>
                    <div className="wbMono" style={{ marginTop: "6px", fontSize: "11.5px", color: "#687871" }}>
                      {selectedRule.theme.join(" / ")}
                    </div>
                  </div>
                </div>
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">推荐训练卡与角色</span>
                  <div className="wbDetailKvValue">
                    <CardLinkPills ids={selectedRule.recommended_card_ids} cardRoles={selectedRule.card_roles} />
                    {selectedRule.card_roles && selectedRule.card_roles.length > 0 ? (
                      <p className="wbMutedNote" style={{ marginTop: "6px" }}>
                        已按规则 card_roles 标明今日主练、备用练习与长期练习角色，点击卡片直达训练卡详情。
                      </p>
                    ) : null}
                  </div>
                </div>
                <DetailKv label="推荐理由" value={selectedRule.reason} />
                <DetailKv label="今日建议" value={selectedRule.today_suggestion} />
                <DetailKv label="长期建议" value={selectedRule.long_term_suggestion || "按单次情绪场景推送"} />
              </div>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">适用边界与来源</h3>
              <div className="wbDetailKvList">
                <DetailKv label="不适用情形" value={selectedRule.not_suitable_when} />
                <DetailKv label="边界提示" value={selectedRule.boundary_notice} />
                <DetailKv label="规则来源" value={displaySourceType(selectedRule.source_type)} />
                <DetailKv label="审核状态" value={displayStatus(selectedRule.review_status)} />
                {selectedRule.approval_status ? (
                  <DetailKv label="审批进度" value={displayStatus(selectedRule.approval_status)} />
                ) : null}
                {typeof selectedRule.allow_controlled_cards === "boolean" ? (
                  <DetailKv
                    label="允许受控分级卡"
                    value={selectedRule.allow_controlled_cards ? "允许（须人工场景确认）" : "不允许"}
                  />
                ) : null}
                {typeof selectedRule.max_candidates === "number" ? (
                  <DetailKv label="候选推荐上限" value={`${selectedRule.max_candidates} 张`} />
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="wbEmptyPane">
            <p>从左侧选择一条推荐规则查看详情。</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ProfileRulesView({
  rules,
  total,
  page,
  onPageChange,
  selectedProfileRule,
  selectedProfileId,
  setSelectedProfileId,
  getGovBadgeInfo,
}: {
  rules: StudentProfileRule[];
  total: number;
  page: number;
  onPageChange: (nextPage: number) => void;
  selectedProfileRule?: StudentProfileRule;
  selectedProfileId?: string;
  setSelectedProfileId: (id: string) => void;
  getGovBadgeInfo: (contentType: RuleContentType, itemId: string) => GovernanceBadgeInfo;
}) {
  const govInfo = selectedProfileRule
    ? getGovBadgeInfo("student_profile_rule", selectedProfileRule.id)
    : null;
  const excludedLevels = selectedProfileRule?.trigger?.excluded_risk_levels || [];
  const optionalKeywords = selectedProfileRule?.trigger?.optional_text_keywords || [];

  return (
    <div className="wbSplitLayout">
      <section className="wbPane wbPaneStickyTop80" aria-label="画像规则列表">
        <div className="wbPaneHeader">
          <h2>画像规则列表</h2>
          <span className="countBadge wbTabular">
            本页 {rules.length} / 共 {total} 条
          </span>
        </div>

        {rules.length === 0 ? (
          <div className="wbEmptyPane">
            <p>当前筛选条件下暂无匹配的画像规则。</p>
          </div>
        ) : (
          <>
            <div className="wbListScroll" role="list" aria-label="画像规则分页列表">
              {rules.map((rule) => {
                const rowGov = getGovBadgeInfo("student_profile_rule", rule.id);
                const isActive = selectedProfileId === rule.id;
                return (
                  <button
                    className={`wbListRow ${isActive ? "isActive" : ""}`}
                    key={rule.id}
                    type="button"
                    role="listitem"
                    aria-pressed={isActive}
                    onClick={() => setSelectedProfileId(rule.id)}
                  >
                    <div className="wbListRowTop">
                      <span className="wbListRowTitle">{rule.profile_name}</span>
                      <span className={rule.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
                        {rule.enabled ? "已启用" : "已停用"}
                      </span>
                    </div>
                    <p className="wbListRowExcerpt">{rule.content?.explanation || "暂无说明"}</p>
                    <div className="wbListRowMeta">
                      <span className="wbMono">{rule.profile_code}</span>
                      <div className="wbPillGroup">
                        <span className="wbTabular">
                          {rule.dimensions.length} 个维度 / 推荐 {rule.recommended_card_ids.length} 张卡
                        </span>
                        {rule.trigger?.excluded_risk_levels?.length ? (
                          <span className="wbPill wbPill--danger">
                            排除 {rule.trigger.excluded_risk_levels.map(riskLabel).join("/")}
                          </span>
                        ) : null}
                        {rowGov.tone === "danger" ? (
                          <span className="wbPill wbPill--danger">状态读取失败</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            <WbPaginationBar page={page} pageSize={PAGE_SIZE} total={total} onPageChange={onPageChange} />
          </>
        )}
      </section>

      <section className="wbPane" aria-label="画像规则详情">
        <div className="wbPaneHeader">
          <div>
            <h2>{selectedProfileRule ? selectedProfileRule.profile_name : "画像规则详情"}</h2>
            {selectedProfileRule && govInfo ? (
              <div className="wbSubheaderMeta">
                <span className="wbMono">{selectedProfileRule.id}</span>
                <span className="wbMono">{selectedProfileRule.profile_code}</span>
                <GovernanceStatusPills info={govInfo} />
              </div>
            ) : null}
          </div>
          {selectedProfileRule ? (
            <span className={selectedProfileRule.enabled ? "wbPill wbPill--teal" : "wbPill wbPill--neutral"}>
              {selectedProfileRule.enabled ? "已启用" : "已停用"}
            </span>
          ) : null}
        </div>

        {selectedProfileRule ? (
          <div className="detailContent">
            <div className="wbLinkActionRow">
              <AppLink
                className="wbTonalBtn"
                to={`/content/review?item=${encodeURIComponent(selectedProfileRule.id)}&type=student_profile_rule`}
              >
                在内容审核查看受控版本
              </AppLink>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">触发条件、风险排除与配套练习</h3>
              <div className="wbDetailKvList">
                <DetailKv label="画像名称" value={selectedProfileRule.profile_name} />
                <DetailKv label="触发摘要" value={triggerSummary(selectedProfileRule)} />
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">排除风险等级</span>
                  <div className="wbDetailKvValue">
                    {excludedLevels.length > 0 ? (
                      <div className="wbPillGroup">
                        {excludedLevels.map((lvl) => (
                          <span key={lvl} className="wbPill wbPill--danger">
                            排除 {riskLabel(lvl)}（{lvl}）不生成普通画像反馈
                          </span>
                        ))}
                      </div>
                    ) : (
                      "未单独配置排除风险等级"
                    )}
                  </div>
                </div>
                {optionalKeywords.length > 0 ? (
                  <div className="wbDetailKvRow">
                    <span className="wbDetailKvLabel">辅助文本线索词</span>
                    <div className="wbDetailKvValue">
                      <div className="wbPillGroup">
                        {optionalKeywords.map((kw) => (
                          <span key={kw} className="wbPill wbPill--neutral">
                            {kw}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">推荐训练卡</span>
                  <div className="wbDetailKvValue">
                    <CardLinkPills ids={selectedProfileRule.recommended_card_ids} />
                  </div>
                </div>
                <DetailKv label="默认关注等级" value={riskLabel(selectedProfileRule.risk_level)} />
                <DetailKv label="需人工复核" value={selectedProfileRule.requires_review ? "是" : "否"} />
              </div>
            </div>

            {selectedProfileRule.content ? (
              <div className="wbDetailBlock">
                <h3 className="wbDetailBlockTitle">画像支持文案与边界说明</h3>
                <div className="wbDetailKvList">
                  <DetailKv label="展示标题" value={selectedProfileRule.content.title} />
                  <DetailKv label="状态说明" value={selectedProfileRule.content.explanation} />
                  <DetailKv label="优势肯定" value={selectedProfileRule.content.strength_note} />
                  <DetailKv label="今日一小步" value={selectedProfileRule.content.small_step} />
                  <DetailKv label="边界说明" value={selectedProfileRule.content.boundary_notice} />
                </div>
              </div>
            ) : null}

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">维度摘要</h3>
              <div className="wbSoftBand">
                {selectedProfileRule.dimensions.map((dimension) => (
                  <div key={dimension.key} style={{ display: "grid", gap: "4px" }}>
                    <div className="wbListRowTop">
                      <strong>{dimension.label}</strong>
                      <span className={dimension.level === "high" ? "wbPill wbPill--warn" : "wbPill wbPill--teal"}>
                        {PROFILE_LEVEL_LABELS[dimension.level] || dimension.level}
                      </span>
                    </div>
                    <p style={{ margin: 0, fontSize: "13.5px", color: "#394b44" }}>{dimension.summary}</p>
                    <span className="wbMono" style={{ fontSize: "11.5px", color: "#687871" }}>
                      {dimension.key} / {dimension.level}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {profileRulesContent.safety_notes.length > 0 ? (
              <section className="wbSafetySurface" aria-label="画像安全边界">
                <h4>画像安全边界说明</h4>
                <ul>
                  {profileRulesContent.safety_notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : (
          <div className="wbEmptyPane">
            <p>从左侧选择一条画像规则查看详情。</p>
          </div>
        )}
      </section>
    </div>
  );
}

function DetailKv({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="wbDetailKvRow">
      <span className="wbDetailKvLabel">{label}</span>
      <span className="wbDetailKvValue">
        {value === undefined || value === null || value === "" ? "未填写" : String(value)}
      </span>
    </div>
  );
}
