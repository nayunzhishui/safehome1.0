import { PageHeader } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import assessmentTrainingMap from "../../../../content/assessment_training_map.json";
import diaryTrainingMap from "../../../../content/diary_training_map.json";
import feedbackRules from "../../../../content/feedback_rules.json";
import scalesCatalog from "../../../../content/scales_catalog.json";
import studentProfileRules from "../../../../content/student_profile_rules.json";
import trainingCardsContent from "../../../../content/training_cards.json";
import type { ContentGovernanceInventoryItem, ContentGovernanceVersion } from "../../../../shared/types/api";
import { AppLink, navigate, useLocationState } from "../router";
import { governanceApi } from "../services/domainApi";
import { displayRisk, displaySourceType, displayStatus } from "../utils/displayLabels";

type RiskLevel = "low" | "medium" | "high";
type RuleTab = "feedback" | "profile" | "assessmentTraining" | "diaryTraining";

interface ToastState {
  tone: "success" | "error" | "info";
  text: string;
}

interface FeedbackRule {
  id: string;
  label: string;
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

interface TrainingMapRule {
  rule_id: string;
  source_type: "assessment" | "diary";
  trigger_condition: Record<string, unknown>;
  theme: string[];
  recommended_card_ids: string[];
  reason: string;
  today_suggestion: string;
  long_term_suggestion?: string;
  not_suitable_when: string;
  boundary_notice: string;
  review_status: string;
}

interface TrainingMapContent {
  version: string;
  boundary_notice: string;
  rules: TrainingMapRule[];
}

const rulesContent = feedbackRules as FeedbackRulesContent;
const profileRulesContent = studentProfileRules as StudentProfileRulesContent;
const assessmentTrainingContent = assessmentTrainingMap as TrainingMapContent;
const diaryTrainingContent = diaryTrainingMap as TrainingMapContent;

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

// Local read-only keyword heuristics matching feedback_rules.json themes (no DB mutation)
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

const SIMULATOR_PRESETS: ReadonlyArray<{ label: string; scene: string; text: string; intensity: number }> = [
  { label: "作业催促升级", scene: "作业拖延", text: "说了多少遍还磨蹭，真是不让人省心", intensity: 7 },
  { label: "考后灾难联想", scene: "考试出分", text: "这次又考砸了，以后肯定没戏了怎么办", intensity: 8 },
  { label: "冲动后想修复", scene: "亲子沟通", text: "刚才没忍住发火了，现在很后悔想跟孩子道歉", intensity: 5 },
];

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

function formatTriggerCondition(condition: Record<string, unknown>): Array<{ label: string; value: string; raw: string }> {
  const entries = Object.entries(condition || {}).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!entries.length) return [{ label: "匹配方式", value: "通用兜底匹配", raw: "default" }];
  return entries.map(([k, v]) => ({
    label: CONDITION_KEY_LABELS[k] || k,
    value: translateConditionValue(k, v),
    raw: `${k}=${Array.isArray(v) ? v.join(",") : String(v)}`,
  }));
}

function triggerSummary(rule: StudentProfileRule) {
  const conditions = Object.entries(rule.trigger?.score_conditions ?? {})
    .map(([key, value]) => `${SCORE_CONDITION_LABELS[key] || key} ${value}`)
    .join("、");
  const confidence = rule.trigger?.confidence_min ? `置信度下限 ${Math.round(rule.trigger.confidence_min * 100)}%` : "";
  return [conditions, confidence].filter(Boolean).join("；") || "常规条件匹配";
}

function theoryLabel(value?: string) {
  if (!value) return "未填写";
  return THEORY_SOURCE_LABELS[value] || value;
}

function riskLabel(value: RiskLevel) {
  const labels: Record<RiskLevel, string> = { low: "常规关注", medium: "建议关注", high: "高风险" };
  return labels[value] ?? value;
}

function reviewPillClass(status?: string) {
  if (status === "enabled" || status === "pilot_ready" || status === "manual_reviewed_small_batch" || status === "production_approved") {
    return "wbPill wbPill--teal";
  }
  if (status === "pending_review" || status === "draft") return "wbPill wbPill--warn";
  if (status === "disabled" || status === "rejected") return "wbPill wbPill--danger";
  return "wbPill wbPill--neutral";
}

function riskPillClass(level?: string) {
  if (level === "high") return "wbPill wbPill--danger";
  if (level === "medium") return "wbPill wbPill--warn";
  return "wbPill wbPill--teal";
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | boolean | undefined | null>>) {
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

  // Read-only local simulator state
  const [simScene, setSimScene] = useState("作业拖延");
  const [simText, setSimText] = useState("说了多少遍还磨蹭，真是不让人省心");
  const [simIntensity, setSimIntensity] = useState(7);

  // Live governance badges
  const [liveVersions, setLiveVersions] = useState<Record<string, ContentGovernanceVersion>>({});
  const [liveInventory, setLiveInventory] = useState<Record<string, ContentGovernanceInventoryItem>>({});
  const [toast, setToast] = useState<ToastState | null>(null);

  const cardFilterId = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return (params.get("card") || "").trim();
  }, [location.search]);

  useEffect(() => {
    let active = true;
    const ruleTypes = ["feedback_rule", "student_profile_rule", "assessment_training_rule", "diary_training_rule"];
    Promise.allSettled([
      ...ruleTypes.map((ct) => governanceApi.listContentGovernanceVersions({ content_type: ct })),
      ...ruleTypes.map((ct) => governanceApi.getContentGovernanceInventory({ content_type: ct })),
    ]).then((results) => {
      if (!active) return;
      const nextVersions: Record<string, ContentGovernanceVersion> = {};
      const nextInventory: Record<string, ContentGovernanceInventoryItem> = {};
      results.slice(0, 4).forEach((res) => {
        if (res.status === "fulfilled") {
          const items = (res.value as { items: ContentGovernanceVersion[] }).items || [];
          for (const item of items) {
            const key = `${item.content_type}:${item.item_id}`;
            if (!nextVersions[key]) nextVersions[key] = item;
          }
        }
      });
      results.slice(4).forEach((res) => {
        if (res.status === "fulfilled") {
          const items = (res.value as { items: ContentGovernanceInventoryItem[] }).items || [];
          for (const item of items) {
            nextInventory[`${item.content_type}:${item.item_id}`] = item;
          }
        }
      });
      setLiveVersions(nextVersions);
      setLiveInventory(nextInventory);
    });
    return () => {
      active = false;
    };
  }, []);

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
    if (cardHitCounts.feedback > 0) setActiveTab("feedback");
    else if (cardHitCounts.assessmentTraining > 0) setActiveTab("assessmentTraining");
    else if (cardHitCounts.diaryTraining > 0) setActiveTab("diaryTraining");
    else if (cardHitCounts.profile > 0) setActiveTab("profile");
  }, [cardFilterId, cardHitCounts.feedback, cardHitCounts.assessmentTraining, cardHitCounts.diaryTraining, cardHitCounts.profile]);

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
      const hay = `${rule.id} ${rule.label} ${rule.explanation} ${rule.supportive_feedback} ${theoryLabel(rule.theory_source)} ${cards}`.toLowerCase();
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
      const hay = `${rule.id} ${rule.profile_code} ${rule.profile_name} ${rule.content?.explanation || ""} ${dims} ${cards}`.toLowerCase();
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

  const selectedRule = useMemo(
    () => filteredFeedbackRules.find((rule) => rule.id === selectedId) ?? filteredFeedbackRules[0],
    [filteredFeedbackRules, selectedId],
  );
  const selectedProfileRule = useMemo(
    () => filteredProfileRules.find((rule) => rule.id === selectedProfileId) ?? filteredProfileRules[0],
    [filteredProfileRules, selectedProfileId],
  );
  const selectedAssessmentTrainingRule = useMemo(
    () =>
      filteredAssessmentRules.find((rule) => rule.rule_id === selectedAssessmentTrainingId) ??
      filteredAssessmentRules[0],
    [filteredAssessmentRules, selectedAssessmentTrainingId],
  );
  const selectedDiaryTrainingRule = useMemo(
    () =>
      filteredDiaryRules.find((rule) => rule.rule_id === selectedDiaryTrainingId) ?? filteredDiaryRules[0],
    [filteredDiaryRules, selectedDiaryTrainingId],
  );

  // Tab KPI metrics (strictly numeric tabular-nums — ZERO long strings in KPI values!)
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

  // Local read-only rule hit simulator computation
  const simulationResult = useMemo(() => {
    const normalized = simText.trim();
    const simulatedRisk: RiskLevel = simIntensity >= 8 ? "medium" : "low";
    const matchedFeedback = rulesContent.rules.filter((rule) => {
      const matcher = LOCAL_FEEDBACK_MATCHERS.find((m) => m.ruleId === rule.id);
      if (!matcher) return false;
      return matcher.keywords.some((kw) => normalized.includes(kw));
    });
    const matchedFeedbackIds = new Set(matchedFeedback.map((r) => r.id));

    const matchedDiary = diaryTrainingContent.rules.filter((rule) => {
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

    const cardIds = Array.from(
      new Set([
        ...matchedFeedback.flatMap((r) => r.recommended_card_ids),
        ...matchedDiary.flatMap((r) => r.recommended_card_ids),
      ]),
    );

    return { simulatedRisk, matchedFeedback, matchedDiary, cardIds };
  }, [simScene, simText, simIntensity]);

  function getGovBadge(contentType: string, itemId: string) {
    const ver = liveVersions[`${contentType}:${itemId}`] || liveInventory[`${contentType}:${itemId}`]?.governed_version;
    return ver ? `${ver.version}（${displayStatus(ver.status)}）` : null;
  }

  function handleTabChange(nextTab: RuleTab) {
    setActiveTab(nextTab);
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
      const headers = ["规则编码", "画像名称", "启用状态", "触发条件", "维度数量", "推荐训练卡"];
      const rows = filteredProfileRules.map((r) => [
        r.id,
        r.profile_name,
        r.enabled ? "已启用" : "已停用",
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
    const headers = ["规则编码", "规则标题", "来源类型", "审核状态", "匹配条件", "推荐训练卡", "推荐理由", "今日建议"];
    const rows = list.map((r) => [
      r.rule_id,
      readableRuleTitle(r),
      displaySourceType(r.source_type),
      displayStatus(r.review_status),
      formatTriggerCondition(r.trigger_condition)
        .map((c) => `${c.label}：${c.value}`)
        .join("；"),
      r.recommended_card_ids.map((id) => trainingCardTitles.get(id) || id).join(" / "),
      r.reason,
      r.today_suggestion,
    ]);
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

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="规则配置查看">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>反馈与推荐规则</h1>
          <p className="summary">
            查阅反馈触发规则、画像匹配规则以及测评与情绪记录对应的训练卡推荐逻辑，支持按训练卡跨页反查与本地只读试算。
          </p>
          <div className="wbSubheaderMeta" style={{ marginTop: "6px" }}>
            <span className="wbPill wbPill--neutral wbMono">当前规则集版本：{activeVersionString}</span>
            {activeTab === "profile" ? (
              <span className={reviewPillClass(profileRulesContent.review_status)}>
                画像规则集状态：{displayStatus(profileRulesContent.review_status)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="dashboardActions">
          <AppLink className="secondaryButton" to="/dashboard">
            返回总览
          </AppLink>
          <AppLink className="secondaryButton" to="/content/cards">
            查看训练卡
          </AppLink>
          <button className="secondaryButton" type="button" onClick={exportCurrentTabCsv}>
            导出规则清单 CSV
          </button>
        </div>
      </PageHeader>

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

      <div className="wbToolbar wbToolbar--split" aria-label="规则分类与筛选">
        <div className="wbSegmented" role="tablist" aria-label="规则分类">
          {(
            [
              { key: "feedback", label: "反馈规则", count: cardHitCounts.feedback },
              { key: "profile", label: "画像规则", count: cardHitCounts.profile },
              { key: "assessmentTraining", label: "测评推荐", count: cardHitCounts.assessmentTraining },
              { key: "diaryTraining", label: "记录推荐", count: cardHitCounts.diaryTraining },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              className={`wbSegmentedBtn ${activeTab === tab.key ? "isActive" : ""}`}
              onClick={() => handleTabChange(tab.key)}
            >
              <span>{tab.label}</span>
              <span className="wbSegmentedCount">{tab.count}</span>
            </button>
          ))}
        </div>

        <div className="wbToolbarGroup" style={{ flex: "1 1 360px", justifyContent: "flex-end" }}>
          {activeTab === "feedback" ? (
            <select
              className="wbSelect"
              aria-label="按关注等级筛选"
              value={feedbackRiskFilter}
              onChange={(event) => setFeedbackRiskFilter(event.target.value as "" | "low" | "medium")}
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
                onChange={(event) => setReviewStatusFilter(event.target.value)}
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
                onChange={(event) => setWorksheetFilter(event.target.value)}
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
                onChange={(event) => setReviewStatusFilter(event.target.value)}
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
                onChange={(event) => setSceneFilter(event.target.value)}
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
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索主题、量表名、场景或训练卡"
              aria-label="关键词检索规则"
            />
            {keyword ? (
              <button type="button" className="wbSearchClear" aria-label="清空检索词" onClick={() => setKeyword("")}>
                ×
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="metricGrid" aria-label="规则概况">
        {activeTab === "feedback" ? (
          <>
            <button
              type="button"
              className={`wbMetricButton ${feedbackRiskFilter === "" ? "isActive" : ""}`}
              onClick={() => setFeedbackRiskFilter("")}
            >
              <span>反馈规则数</span>
              <strong className="wbTabular">{rulesContent.rules.length}</strong>
              <span className="wbMetricSub">全部核心情绪反馈规则</span>
            </button>
            <button
              type="button"
              className={`wbMetricButton ${feedbackRiskFilter === "medium" ? "isActive" : ""}`}
              onClick={() => setFeedbackRiskFilter((current) => (current === "medium" ? "" : "medium"))}
            >
              <span>中高关注规则</span>
              <strong className="wbTabular">{mediumOrHighRules}</strong>
              <span className="wbMetricSub">点击筛选建议人工关注规则</span>
            </button>
            <div className="metricCard">
              <span>关联训练卡</span>
              <strong className="wbTabular">{feedbackCardCount}</strong>
              <span className="wbMetricSub">去重统计关联训练卡数</span>
            </div>
            <div className="metricCard">
              <span>安全说明条数</span>
              <strong className="wbTabular">{rulesContent.safety_notes.length}</strong>
              <span className="wbMetricSub">自动附加的边界与熔断说明</span>
            </div>
          </>
        ) : null}

        {activeTab === "profile" ? (
          <>
            <div className="metricCard">
              <span>画像规则数</span>
              <strong className="wbTabular">{profileRulesContent.rules.length}</strong>
              <span className="wbMetricSub">阶段性支持画像匹配规则</span>
            </div>
            <div className="metricCard">
              <span>已启用规则</span>
              <strong className="wbTabular">{enabledProfileCount}</strong>
              <span className="wbMetricSub">当前参与画像计算的规则数</span>
            </div>
            <div className="metricCard">
              <span>关联训练卡</span>
              <strong className="wbTabular">{profileCardCount}</strong>
              <span className="wbMetricSub">匹配画像后的推荐练习卡</span>
            </div>
            <div className="metricCard">
              <span>覆盖维度数</span>
              <strong className="wbTabular">{profileDimCount}</strong>
              <span className="wbMetricSub">压力敏感 / 调节 / 自我支持</span>
            </div>
          </>
        ) : null}

        {activeTab === "assessmentTraining" ? (
          <>
            <button
              type="button"
              className={`wbMetricButton ${reviewStatusFilter === "" ? "isActive" : ""}`}
              onClick={() => setReviewStatusFilter("")}
            >
              <span>测评推荐规则</span>
              <strong className="wbTabular">{assessmentTrainingContent.rules.length}</strong>
              <span className="wbMetricSub">点击查看全部测评维度推荐</span>
            </button>
            <div className="metricCard">
              <span>覆盖量表数</span>
              <strong className="wbTabular">{distinctAssessmentWorksheets.length}</strong>
              <span className="wbMetricSub">覆盖全部已上线自评量表</span>
            </div>
            <div className="metricCard">
              <span>关联训练卡</span>
              <strong className="wbTabular">{assessmentCardCount}</strong>
              <span className="wbMetricSub">去重统计覆盖的训练卡数</span>
            </div>
            <button
              type="button"
              className={`wbMetricButton ${reviewStatusFilter === "draft" ? "isActive" : ""}`}
              onClick={() => setReviewStatusFilter((current) => (current === "draft" ? "" : "draft"))}
            >
              <span>已审核规则</span>
              <strong className="wbTabular">{assessmentApprovedCount}</strong>
              <span className="wbMetricSub">草稿 {assessmentDraftCount} 条（点击筛选草稿）</span>
            </button>
          </>
        ) : null}

        {activeTab === "diaryTraining" ? (
          <>
            <button
              type="button"
              className={`wbMetricButton ${reviewStatusFilter === "" ? "isActive" : ""}`}
              onClick={() => setReviewStatusFilter("")}
            >
              <span>记录推荐规则</span>
              <strong className="wbTabular">{diaryTrainingContent.rules.length}</strong>
              <span className="wbMetricSub">情绪日记与场景映射规则</span>
            </button>
            <div className="metricCard">
              <span>覆盖场景数</span>
              <strong className="wbTabular">{distinctDiaryScenes.length}</strong>
              <span className="wbMetricSub">覆盖高频亲子与养育冲突场景</span>
            </div>
            <div className="metricCard">
              <span>关联训练卡</span>
              <strong className="wbTabular">{diaryCardCount}</strong>
              <span className="wbMetricSub">去重统计关联训练卡数</span>
            </div>
            <button
              type="button"
              className={`wbMetricButton ${reviewStatusFilter === "enabled" ? "isActive" : ""}`}
              onClick={() => setReviewStatusFilter((current) => (current === "enabled" ? "" : "enabled"))}
            >
              <span>已启用规则</span>
              <strong className="wbTabular">{diaryEnabledCount}</strong>
              <span className="wbMetricSub">
                待审核 {diaryPendingCount} / 草稿 {diaryDraftCount}
              </span>
            </button>
          </>
        ) : null}
      </div>

      <details className="wbSourceDetails">
        <summary>轻量规则命中试算器（只读模拟匹配，不写库）</summary>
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
            模拟记录文本
            <input
              value={simText}
              onChange={(event) => setSimText(event.target.value)}
              placeholder="输入一句家长或学生表达测试规则命中"
            />
          </label>
          <label className="wbFormField">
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
        </div>

        <div className="wbTemplateBar" style={{ marginTop: "10px" }}>
          <span style={{ fontSize: "12px", color: "#5e6f68" }}>快捷试算样例：</span>
          {SIMULATOR_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="wbTemplateBtn"
              onClick={() => {
                setSimScene(preset.scene);
                setSimText(preset.text);
                setSimIntensity(preset.intensity);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="wbSimulatorResult">
          <div className="wbSubheaderMeta">
            <span className="wbPill wbPill--teal">纯本地只读试算，不写入数据库</span>
            <span className={riskPillClass(simulationResult.simulatedRisk)}>
              模拟关注等级：{riskLabel(simulationResult.simulatedRisk)}
            </span>
            <span className="wbTabular">
              命中反馈规则 {simulationResult.matchedFeedback.length} 条 / 记录推荐 {simulationResult.matchedDiary.length} 条
            </span>
          </div>
          {simulationResult.matchedFeedback.length > 0 ? (
            <div className="wbSoftBand">
              <strong>命中反馈规则：</strong>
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
              当前文本未命中特定语言反馈规则，将按所选场景（{simScene}）走场景兜底推荐。
            </p>
          )}
          <div>
            <span style={{ fontSize: "13px", fontWeight: 600, color: "#3d4f48", display: "block", marginBottom: "6px" }}>
              试算命中的推荐训练卡（点击直达详情）：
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
              <span style={{ fontSize: "13px", color: "#687770" }}>暂无匹配的训练卡。</span>
            )}
          </div>
        </div>
      </details>

      {activeTab === "feedback" ? (
        <FeedbackRulesView
          rules={filteredFeedbackRules}
          selectedRule={selectedRule}
          setSelectedId={setSelectedId}
          getGovBadge={getGovBadge}
        />
      ) : null}

      {activeTab === "profile" ? (
        <ProfileRulesView
          rules={filteredProfileRules}
          selectedProfileRule={selectedProfileRule}
          selectedProfileId={selectedProfileId}
          setSelectedProfileId={setSelectedProfileId}
          getGovBadge={getGovBadge}
        />
      ) : null}

      {activeTab === "assessmentTraining" ? (
        <TrainingMapRulesView
          rules={filteredAssessmentRules}
          selectedRule={selectedAssessmentTrainingRule}
          selectedRuleId={selectedAssessmentTrainingRule?.rule_id}
          setSelectedRuleId={setSelectedAssessmentTrainingId}
          title="测评推荐规则"
          contentType="assessment_training_rule"
          getGovBadge={getGovBadge}
        />
      ) : null}

      {activeTab === "diaryTraining" ? (
        <TrainingMapRulesView
          rules={filteredDiaryRules}
          selectedRule={selectedDiaryTrainingRule}
          selectedRuleId={selectedDiaryTrainingRule?.rule_id}
          setSelectedRuleId={setSelectedDiaryTrainingId}
          title="记录推荐规则"
          contentType="diary_training_rule"
          getGovBadge={getGovBadge}
        />
      ) : null}
    </section>
  );
}

function CardLinkPills({ ids }: { ids: string[] }) {
  if (!ids.length) return <span>未配置推荐训练卡</span>;
  return (
    <div className="wbPillGroup">
      {ids.map((id) => (
        <AppLink key={id} className="wbRuleLinkPill" to={`/content/cards?card=${encodeURIComponent(id)}`}>
          {trainingCardTitles.get(id) || id}
        </AppLink>
      ))}
    </div>
  );
}

function FeedbackRulesView({
  rules,
  selectedRule,
  setSelectedId,
  getGovBadge,
}: {
  rules: FeedbackRule[];
  selectedRule?: FeedbackRule;
  setSelectedId: (id: string) => void;
  getGovBadge: (contentType: string, itemId: string) => string | null;
}) {
  const govBadge = selectedRule ? getGovBadge("feedback_rule", selectedRule.id) : null;
  return (
    <div className="wbSplitLayout">
      <section className="wbPane" aria-label="反馈规则列表">
        <div className="wbPaneHeader">
          <h2>反馈规则列表</h2>
          <span className="countBadge wbTabular">{rules.length} 条</span>
        </div>

        <div className="wbListScroll">
          {rules.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下暂无匹配的反馈规则。</p>
            </div>
          ) : (
            rules.map((rule) => (
              <button
                className={`wbListRow ${selectedRule?.id === rule.id ? "isActive" : ""}`}
                key={rule.id}
                type="button"
                onClick={() => setSelectedId(rule.id)}
              >
                <div className="wbListRowTop">
                  <span className="wbListRowTitle">{rule.label}</span>
                  <span className={riskPillClass(rule.risk_level)}>{displayRisk(rule.risk_level)}</span>
                </div>
                <p className="wbListRowExcerpt">{rule.explanation}</p>
                <div className="wbListRowMeta">
                  <span className="wbMono">{rule.id}</span>
                  <span className="wbTabular">
                    {displayStatus(rule.review_status)} / 推荐 {rule.recommended_card_ids.length} 张卡
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      </section>

      <section className="wbPane" aria-label="反馈规则详情">
        <div className="wbPaneHeader">
          <div>
            <h2>{selectedRule ? selectedRule.label : "反馈规则详情"}</h2>
            {selectedRule ? (
              <div className="wbSubheaderMeta">
                <span className="wbMono">{selectedRule.id}</span>
                {govBadge ? <span className="wbPill wbPill--teal">受控版本：{govBadge}</span> : null}
              </div>
            ) : null}
          </div>
          {selectedRule ? <span className={riskPillClass(selectedRule.risk_level)}>{displayRisk(selectedRule.risk_level)}</span> : null}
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
  selectedRule,
  selectedRuleId,
  setSelectedRuleId,
  title,
  contentType,
  getGovBadge,
}: {
  rules: TrainingMapRule[];
  selectedRule?: TrainingMapRule;
  selectedRuleId?: string;
  setSelectedRuleId: (id: string) => void;
  title: string;
  contentType: "assessment_training_rule" | "diary_training_rule";
  getGovBadge: (contentType: string, itemId: string) => string | null;
}) {
  const govBadge = selectedRule ? getGovBadge(contentType, selectedRule.rule_id) : null;
  const conditionItems = selectedRule ? formatTriggerCondition(selectedRule.trigger_condition) : [];
  return (
    <div className="wbSplitLayout">
      <section className="wbPane" aria-label={`${title}列表`}>
        <div className="wbPaneHeader">
          <h2>{title}</h2>
          <span className="countBadge wbTabular">{rules.length} 条</span>
        </div>

        <div className="wbListScroll">
          {rules.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下暂无匹配的{title}。</p>
            </div>
          ) : (
            rules.map((rule) => (
              <button
                className={`wbListRow ${selectedRuleId === rule.rule_id ? "isActive" : ""}`}
                key={rule.rule_id}
                type="button"
                onClick={() => setSelectedRuleId(rule.rule_id)}
              >
                <div className="wbListRowTop">
                  <span className="wbListRowTitle">{readableRuleTitle(rule)}</span>
                  <span className={reviewPillClass(rule.review_status)}>{displayStatus(rule.review_status)}</span>
                </div>
                <p className="wbListRowExcerpt">{rule.reason}</p>
                <div className="wbListRowMeta">
                  <span className="wbMono">{rule.rule_id}</span>
                  <span className="wbTabular">
                    {displaySourceType(rule.source_type)} / 推荐 {rule.recommended_card_ids.length} 张卡
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      </section>

      <section className="wbPane" aria-label={`${title}详情`}>
        <div className="wbPaneHeader">
          <div>
            <h2>{selectedRule ? readableRuleTitle(selectedRule) : `${title}详情`}</h2>
            {selectedRule ? (
              <div className="wbSubheaderMeta">
                <span className="wbMono">{selectedRule.rule_id}</span>
                {govBadge ? <span className="wbPill wbPill--teal">受控版本：{govBadge}</span> : null}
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
              <h3 className="wbDetailBlockTitle">匹配条件与训练卡推荐</h3>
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
                  <span className="wbDetailKvLabel">推荐训练卡</span>
                  <div className="wbDetailKvValue">
                    <CardLinkPills ids={selectedRule.recommended_card_ids} />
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
  selectedProfileRule,
  selectedProfileId,
  setSelectedProfileId,
  getGovBadge,
}: {
  rules: StudentProfileRule[];
  selectedProfileRule?: StudentProfileRule;
  selectedProfileId?: string;
  setSelectedProfileId: (id: string) => void;
  getGovBadge: (contentType: string, itemId: string) => string | null;
}) {
  const govBadge = selectedProfileRule ? getGovBadge("student_profile_rule", selectedProfileRule.id) : null;
  return (
    <div className="wbSplitLayout">
      <section className="wbPane wbPaneStickyTop80" aria-label="画像规则列表">
        <div className="wbPaneHeader">
          <h2>画像规则列表</h2>
          <span className="countBadge wbTabular">{rules.length} 条</span>
        </div>

        <div className="wbListScroll">
          {rules.length === 0 ? (
            <div className="wbEmptyPane">
              <p>当前筛选条件下暂无匹配的画像规则。</p>
            </div>
          ) : (
            rules.map((rule) => (
              <button
                className={`wbListRow ${selectedProfileId === rule.id ? "isActive" : ""}`}
                key={rule.id}
                type="button"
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
                  <span className="wbTabular">
                    {rule.dimensions.length} 个维度 / 推荐 {rule.recommended_card_ids.length} 张卡
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      </section>

      <section className="wbPane" aria-label="画像规则详情">
        <div className="wbPaneHeader">
          <div>
            <h2>{selectedProfileRule ? selectedProfileRule.profile_name : "画像规则详情"}</h2>
            {selectedProfileRule ? (
              <div className="wbSubheaderMeta">
                <span className="wbMono">{selectedProfileRule.id}</span>
                <span className="wbMono">{selectedProfileRule.profile_code}</span>
                {govBadge ? <span className="wbPill wbPill--teal">受控版本：{govBadge}</span> : null}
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
              <h3 className="wbDetailBlockTitle">规则与配套</h3>
              <div className="wbDetailKvList">
                <DetailKv label="画像名称" value={selectedProfileRule.profile_name} />
                <DetailKv label="触发摘要" value={triggerSummary(selectedProfileRule)} />
                <div className="wbDetailKvRow">
                  <span className="wbDetailKvLabel">推荐训练卡</span>
                  <div className="wbDetailKvValue">
                    <CardLinkPills ids={selectedProfileRule.recommended_card_ids} />
                  </div>
                </div>
                <DetailKv label="关注等级" value={riskLabel(selectedProfileRule.risk_level)} />
                <DetailKv label="需人工复核" value={selectedProfileRule.requires_review ? "是" : "否"} />
              </div>
            </div>

            <div className="wbDetailBlock">
              <h3 className="wbDetailBlockTitle">维度摘要</h3>
              <div className="wbSoftBand">
                {selectedProfileRule.dimensions.map((dimension) => (
                  <div key={dimension.key} style={{ display: "grid", gap: "4px" }}>
                    <div className="wbListRowTop">
                      <strong>{dimension.label}</strong>
                      <span
                        className={
                          dimension.level === "high" ? "wbPill wbPill--warn" : "wbPill wbPill--teal"
                        }
                      >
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
      <span className="wbDetailKvValue">{value === undefined || value === null || value === "" ? "未填写" : String(value)}</span>
    </div>
  );
}
