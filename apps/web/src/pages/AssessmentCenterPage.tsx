// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// Web 统一「支持性测评中心」（Stage 13 · W13-07）：
// 与小程序全量 33 份分类量表齐平（全部 / 家长育儿 / 成人自我照顾 / 学生自助），
// 全链路打通 17 支可播 SA-* 科普动画（覆盖 20 份核心量表）与测前三句导览（pre_test_guide），
// 支持 layoutId 滑轨、本机续答草稿透出、折叠题号快跳与键盘作答、无双主按钮冲突、
// 报告页阅读丝带/纵向对比/关联知识卡与训练卡四环闭环，并严守高危零装饰安全锁。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CompanionShell } from "../components/CompanionShell";
import {
  InkBrushUnderline,
  resetOpticalSurface,
  updateOpticalSurface,
} from "../components/CompanionMotionFx";
import { SpringNumberTicker } from "../components/SpringNumberTicker";
import { ArticleReadingRibbon } from "../components/ScrollInkFocusSection";
import {
  ScaleExplainerPreGuide,
  type RelatedKnowledgeLink,
} from "../components/ScaleExplainerPreGuide";
import { AppLink, navigate, useLocationState } from "../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../services/authState";
import {
  getAssessmentWorksheet,
  getMyAssessmentResult,
  listAssessmentWorksheets,
  listMyAssessmentResults,
  listScaleExplainers,
  submitAssessmentWorksheet,
  type AssessmentDimensionGuide,
  type AssessmentDimensionScore,
  type AssessmentResultDetail,
  type AssessmentSummaryItem,
  type AssessmentWorksheetDetail,
  type ScaleExplainerItem,
} from "../services/domains/assessmentCenterApi";
import {
  getContentLibrary,
  type KnowledgeCardItem,
} from "../services/domains/contentLibraryApi";
import {
  getAssessmentResultHistory,
  listTrainingCards,
  type AssessmentHistoryPoint,
  type AssessmentHistoryResponse,
  type TrainingCardItem,
} from "../services/domains/parentCompanionApi";

type AudienceFilter = "all" | "parent" | "adult" | "student";

const AUDIENCE_TABS: ReadonlyArray<{ key: AudienceFilter; label: string }> = [
  { key: "all", label: "全部量表" },
  { key: "parent", label: "家长育儿" },
  { key: "adult", label: "成人自我照顾" },
  { key: "student", label: "学生自助" },
];

const AUDIENCE_LABELS: Record<string, string> = {
  parent: "家长育儿",
  adult: "成人自我照顾",
  student: "学生自助",
};

interface ThemeGroup {
  key: string;
  label: string;
  shortLabel: string;
  description: string;
}

const THEME_GROUPS: readonly ThemeGroup[] = [
  { key: "parenting", label: "养育压力与亲子反思", shortLabel: "养育与反思", description: "梳理带娃消耗、反思习惯与沟通余地" },
  { key: "compassion", label: "自我关怀与正念减压", shortLabel: "自我关怀", description: "观察对自己的苛责倾向、觉察与接纳空间" },
  { key: "emotion", label: "情绪调节与状态自查", shortLabel: "情绪与状态", description: "了解近期情绪波动、压力与身心负荷" },
  { key: "resilience", label: "心理韧性与社会支持", shortLabel: "心理韧性", description: "盘点抗压弹性、生活满意度与身边资源" },
  { key: "student_growth", label: "学业投入与青春期成长", shortLabel: "学业与成长", description: "帮助学生看清学习动力、弹性与归因习惯" },
  { key: "relationship", label: "人际沟通与关系探索", shortLabel: "人际关系", description: "理解关系里的期待、担心与主动表达" },
  { key: "lifestyle", label: "性格特征与生活方式", shortLabel: "性格与生活", description: "认识个人风格与日常身心照料节奏" },
];

interface ScaleGuideMeta {
  /** Only displayed as a supplemental badge if the cleaned title does not already contain it. */
  abbr?: string;
  purpose: string;
}

const SCALE_GUIDE_MAP: Record<string, ScaleGuideMeta> = {
  parental_burnout_pba: {
    abbr: "PBA",
    purpose: "看看最近带娃精力消耗到哪一格，定位最需要喘口气的地方。",
  },
  parent_reflective_functioning_prfq: {
    abbr: "PRFQ",
    purpose: "观察你在日常亲子冲突里理解孩子心事的把握与留白空间。",
  },
  rfq8_reflective_functioning: {
    abbr: "RFQ-8",
    purpose: "2 分钟快速了解自己在情绪上来时读懂自己与他人的习惯。",
  },
  acceptance_action_aaq2: {
    abbr: "AAQ-II",
    purpose: "看看卡在难受念头里时，自己有多容易被情绪牵着走。",
  },
  mindful_attention_awareness_maas: {
    abbr: "MAAS",
    purpose: "觉察日常忙碌里有多少时刻在自动挡运行，或能稳稳回到当下。",
  },
  fmi_12_mindfulness: {
    abbr: "FMI-12",
    purpose: "回看最近一周不带苛责地留意当下呼吸与感受的程度。",
  },
  self_compassion_scs_cn: {
    abbr: "SCS-26",
    purpose: "了解自己犯错或累垮时，是习惯苛责自己还是能温和扶自己一把。",
  },
  emotion_regulation_erq: {
    abbr: "ERQ",
    purpose: "看清自己平时更常用换角度想，还是靠硬憋来应对情绪波动。",
  },
  gad7_anxiety: {
    abbr: "GAD-7",
    purpose: "梳理过去两周紧张担忧、坐立不安等感受出现的频率。",
  },
  phq9_cesd10_depression: {
    abbr: "PHQ-9",
    purpose: "梳理过去两周提不起劲、睡眠胃口变化与低落感受的频率。",
  },
  ghq12_general_health: {
    abbr: "GHQ-12",
    purpose: "快速盘点近两三周睡眠、精力与日常应对压力的整体状态。",
  },
  epq_emotional_stability_24: {
    abbr: "EPQ",
    purpose: "观察自己平时情绪起伏快慢与受外界波及时的敏感程度。",
  },
  cd_risc10_brief_resilience: {
    abbr: "CD-RISC-10",
    purpose: "看看遇到突发变故或挫折时，自己稳住节奏和回弹的能力。",
  },
  perceived_social_support_psss: {
    abbr: "PSSS",
    purpose: "盘点身边家人、朋友与熟人里，实际能搭把手和倾诉的资源。",
  },
  swls_life_satisfaction: {
    abbr: "SWLS",
    purpose: "用 5 道短题快速给近期整体生活满意度留一张基线快照。",
  },
  regulatory_focus_general_18: {
    purpose: "了解自己平时更看重争取进步，还是更优先避免出错和损失。",
  },
  hplp_c_health_promoting_lifestyle: {
    abbr: "HPLP-IIR",
    purpose: "全面盘点作息运动、饮食照料与减压习惯等日常健康节奏。",
  },
  big_five_bfi_60: {
    abbr: "BFI-2",
    purpose: "从外向、宜人、尽责、情绪敏感与开放五个角度认识个人风格。",
  },
  big_five_tipi_10: {
    abbr: "TIPI",
    purpose: "2 分钟简版快速勾勒自己在五大日常风格维度上的大致倾向。",
  },
  student_profile_v1: {
    purpose: "综合了解学生近期的学习压力、身边支持资源与自我调节习惯。",
  },
  emotional_resilience_11: {
    purpose: "观察在遇到不顺心或受挫后，平复心情和继续向前的速度。",
  },
  study_engagement_uwes_s_17: {
    abbr: "UWES-S",
    purpose: "了解学习时的精力投入、专注程度与找到成就感的频率。",
  },
  rsca_adolescent_resilience: {
    abbr: "RSCA",
    purpose: "从目标专注、情绪控制与家庭支持几个角度盘点抗压资源。",
  },
  academic_buoyancy_4: {
    purpose: "用 4 道短题看看面对平时测验失利或作业卡壳时的日常回弹力。",
  },
  afq_y8_avoidance_fusion: {
    abbr: "AFQ-Y8",
    purpose: "观察有多容易被担忧想法缠住，或用逃避来躲开难受感。",
  },
  cfi2_cognitive_flexibility: {
    abbr: "CFS",
    purpose: "了解遇到难题或僵局时，想出替代角度与灵活变通的空间。",
  },
  attribution_style_student_36: {
    purpose: "通过 12 个日常情境，了解平时习惯把好坏结果归因到哪里。",
  },
  emotional_intelligence_eis_33: {
    abbr: "EIS",
    purpose: "看看自己平时察觉、表达并借情绪线索照顾自己的熟练度。",
  },
  who5_wellbeing: {
    abbr: "WHO-5",
    purpose: "用 5 道简短题目记录过去两周的精神劲、舒心度与日常活力。",
  },
  cognitive_curiosity_student: {
    abbr: "ECS-C",
    purpose: "了解对新鲜问题保持好奇、愿意主动探索未知的程度。",
  },
  regulatory_focus_relationship_18: {
    purpose: "观察在关系里更倾向主动靠近争取温暖，还是小心防备受伤。",
  },
  micro_ysq_relationship_18: {
    purpose: "梳理关系里常冒出的担心与期待，找到更省力的表达线索。",
  },
  relationship_initiation_intention_action: {
    purpose: "看看想主动靠近或开口表达时，想法、意愿与行动之间的落差。",
  },
};

const STARTER_PARENT_SCALES: ReadonlyArray<{
  id: string;
  tag: string;
  fallbackPurpose: string;
}> = [
  {
    id: "rfq8_reflective_functioning",
    tag: "2 分钟快测",
    fallbackPurpose: "快速看看冲突瞬间，自己多容易读懂孩子和自己的心事。",
  },
  {
    id: "parental_burnout_pba",
    tag: "带娃消耗体检",
    fallbackPurpose: "看清最近带娃精力消耗到哪一格，找准最需要喘口气的地方。",
  },
  {
    id: "parent_reflective_functioning_prfq",
    tag: "亲子理解习惯",
    fallbackPurpose: "观察自己平时猜孩子心思的把握程度，以及是否留出修正空间。",
  },
];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function resolveThemeKey(item: AssessmentSummaryItem): string {
  const id = item.id || "";
  const node = item.reflex_node || "";
  const aud = item.audience_class || "";

  if (aud === "parent") return "parenting";
  if (id.includes("compassion") || id.includes("mindful") || id.includes("fmi_") || node === "awareness" || node === "acceptance") {
    return "compassion";
  }
  if (node === "relationship_support" || id.includes("relationship")) {
    return "relationship";
  }
  if (aud === "student") {
    return "student_growth";
  }
  if (id.includes("gad7") || id.includes("phq9") || id.includes("ghq12") || id.includes("erq") || id.includes("epq")) {
    return "emotion";
  }
  if (id.includes("resilience") || id.includes("psss") || id.includes("swls") || node === "resource" || node === "outcome") {
    return "resilience";
  }
  return "lifestyle";
}

function estimateMinutes(questionCount: number): string {
  const mins = Math.max(1, Math.round(questionCount / 5));
  return `约 ${mins} 分钟`;
}

function formatExplainerDuration(seconds?: number): string {
  const s = Math.round(Number(seconds) || 0);
  if (s <= 0) return "60 秒";
  if (s < 100) return `${s} 秒`;
  return `${Math.round(s / 60)} 分钟`;
}

function cleanWorksheetTitle(item: AssessmentSummaryItem): string {
  const raw = (item.display_title || item.source_title || "支持性自评量表").trim();
  // Normalize "反思功能问卷8题（RFQ-8）" -> "反思功能问卷 8 题" so abbreviation badge aligns uniformly
  const abbr = SCALE_GUIDE_MAP[item.id]?.abbr;
  if (abbr) {
    const escaped = abbr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = raw
      .replace(new RegExp(`[（(]\\s*${escaped}\\s*[）)]`, "gi"), "")
      .replace(/([\u4e00-\u9fa5])(\d+)/g, "$1 $2")
      .replace(/(\d+)([\u4e00-\u9fa5])/g, "$1 $2")
      .trim();
    if (stripped) return stripped;
  }
  return raw;
}

function getSupplementalAbbr(item: AssessmentSummaryItem, title: string): string {
  const abbr = SCALE_GUIDE_MAP[item.id]?.abbr || "";
  if (!abbr) return "";
  const normalizedTitle = title.toUpperCase();
  const normalizedAbbr = abbr.toUpperCase();
  if (normalizedTitle.includes(normalizedAbbr)) return "";
  const baseToken = normalizedAbbr.split("-")[0];
  if (baseToken.length >= 3 && normalizedTitle.includes(baseToken)) return "";
  return abbr;
}

function getScalePurpose(item: AssessmentSummaryItem): string {
  const mapped = SCALE_GUIDE_MAP[item.id]?.purpose;
  if (mapped) return mapped;
  const raw = String(item.instructions || "").trim();
  if (!raw) return "结合近期真实经历逐题作答，用于自我观察与练习参考。";
  const firstSentence = raw.split(/[。！？]/)[0]?.trim();
  if (firstSentence && firstSentence.length <= 44) return `${firstSentence}。`;
  return `${raw.slice(0, 38)}…`;
}

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(0, 16).replace("T", " ");
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(5, 10);
}

function formatSignedDelta(delta: number): string {
  const rounded = Number.isInteger(delta) ? String(delta) : delta.toFixed(2).replace(/\.?0+$/, "");
  if (delta > 0) return `+${rounded}`;
  if (delta < 0) return rounded;
  return "0（持平）";
}

function formatNumericValue(val?: number | null): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, "");
}

function draftKey(userId: string, worksheetId: string): string {
  return `safehome:assessmentDraft:${userId || "guest"}:${worksheetId}`;
}

function readDraft(key: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function readDraftProgressMap(userId: string, worksheetIds: string[]): Record<string, number> {
  if (typeof window === "undefined") return {};
  const map: Record<string, number> = {};
  for (const wid of worksheetIds) {
    const saved = readDraft(draftKey(userId, wid));
    const count = Object.values(saved).filter((v) => String(v || "").trim() !== "").length;
    if (count > 0) map[wid] = count;
  }
  return map;
}

function writeDraft(key: string, values: Record<string, string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // Ignore storage quota errors in restricted browsers
  }
}

function clearDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function normalizeDimensionGuides(
  raw?:
    | AssessmentDimensionGuide[]
    | { items?: AssessmentDimensionGuide[]; boundary?: string }
    | Record<string, AssessmentDimensionGuide>,
): AssessmentDimensionGuide[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if ("items" in raw && Array.isArray(raw.items)) {
    return raw.items;
  }
  return Object.entries(raw).map(([key, item]) => ({
    key,
    ...(typeof item === "object" && item ? item : {}),
  }));
}

function computeBarPercent(dim: AssessmentDimensionScore): { pct: number; displayVal: string; rangeText: string } {
  const val = typeof dim.mean === "number"
    ? dim.mean
    : typeof dim.average === "number"
      ? dim.average
      : typeof dim.score === "number"
        ? dim.score
        : typeof dim.sum === "number"
          ? dim.sum
          : 0;
  const min = typeof dim.min === "number" ? dim.min : 0;
  const max = typeof dim.max === "number" && dim.max > min ? dim.max : Math.max(5, val || 5);
  const pct = Math.max(4, Math.min(100, Math.round(((val - min) / (max - min)) * 100)));
  const displayVal = Number.isInteger(val) ? String(val) : val.toFixed(2);
  const rangeText = `量尺 ${min} 至 ${max}`;
  return { pct, displayVal, rangeText };
}

export function AssessmentCenterPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";

  const cleanPath = location.pathname.replace(/\/+$/, "") || "/assessment";
  const playMatch = cleanPath.match(/^\/assessment\/play\/([^/]+)$/);
  const resultMatch = cleanPath.match(/^\/assessment\/results\/([^/]+)$/);
  const activeWorksheetId = playMatch ? decodeURIComponent(playMatch[1]) : "";
  const activeResultId = resultMatch ? decodeURIComponent(resultMatch[1]) : "";

  if (activeWorksheetId) {
    return <AssessmentPlayView worksheetId={activeWorksheetId} userId={userId} />;
  }
  if (activeResultId) {
    return <AssessmentResultView resultId={activeResultId} userId={userId} />;
  }
  return <AssessmentCatalogView userId={userId} />;
}

function AssessmentCatalogView({ userId }: { userId: string }) {
  const reducedMotion = prefersReducedMotion();
  const [items, setItems] = useState<AssessmentSummaryItem[]>([]);
  const [explainers, setExplainers] = useState<ScaleExplainerItem[]>([]);
  const [boundaryNotice, setBoundaryNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [audience, setAudience] = useState<AudienceFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [activeTopicKey, setActiveTopicKey] = useState<string>("");
  const [recentResults, setRecentResults] = useState<AssessmentResultDetail[]>([]);
  const [resultsLoading, setResultsLoading] = useState(false);

  const loadCatalog = useCallback(() => {
    setLoading(true);
    setError("");
    Promise.all([
      listAssessmentWorksheets(),
      listScaleExplainers().catch(() => ({ explainers: [] as ScaleExplainerItem[] })),
    ])
      .then(([res, expRes]) => {
        setItems(res.items || []);
        setBoundaryNotice(res.boundary_notice || "");
        setExplainers(Array.isArray(expRes.explainers) ? expRes.explainers : []);
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "加载量表目录失败，请稍后重试。");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (!userId) {
      setRecentResults([]);
      return;
    }
    let cancelled = false;
    setResultsLoading(true);
    listMyAssessmentResults(6)
      .then((res) => {
        if (!cancelled) {
          setRecentResults(res.items || []);
          setResultsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRecentResults([]);
          setResultsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const explainerByWorksheetId = useMemo(() => {
    const map: Record<string, ScaleExplainerItem> = {};
    for (const exp of explainers) {
      if (!exp?.id || !Array.isArray(exp.worksheet_ids)) continue;
      for (const wid of exp.worksheet_ids) {
        if (wid && !map[wid]) map[wid] = exp;
      }
    }
    return map;
  }, [explainers]);

  const draftCountsByWorksheetId = useMemo(
    () => readDraftProgressMap(userId, items.map((it) => it.id)),
    [userId, items],
  );

  const audienceCounts = useMemo(() => {
    const counts: Record<AudienceFilter, number> = {
      all: items.length,
      parent: 0,
      adult: 0,
      student: 0,
    };
    items.forEach((item) => {
      const k = item.audience_class;
      if (k === "parent" || k === "adult" || k === "student") {
        counts[k] += 1;
      }
    });
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (audience !== "all" && item.audience_class !== audience) return false;
      if (!q) return true;
      const meta = SCALE_GUIDE_MAP[item.id];
      const haystack = [
        item.display_title || "",
        item.source_title || "",
        cleanWorksheetTitle(item),
        meta?.abbr || "",
        meta?.purpose || "",
        item.category || "",
        AUDIENCE_LABELS[item.audience_class || ""] || "",
        (item.search_keywords || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, audience, keyword]);

  const groupedSections = useMemo(() => {
    const bucket = new Map<string, AssessmentSummaryItem[]>();
    filteredItems.forEach((item) => {
      const k = resolveThemeKey(item);
      const list = bucket.get(k) || [];
      list.push(item);
      bucket.set(k, list);
    });
    return THEME_GROUPS.filter((g) => (bucket.get(g.key) || []).length > 0).map((g) => ({
      ...g,
      items: bucket.get(g.key) || [],
    }));
  }, [filteredItems]);

  const itemById = useMemo(() => {
    const map = new Map<string, AssessmentSummaryItem>();
    items.forEach((it) => map.set(it.id, it));
    return map;
  }, [items]);

  const starterCards = useMemo(() => {
    return STARTER_PARENT_SCALES.map((entry) => {
      const matched = itemById.get(entry.id);
      if (!matched) return null;
      const title = cleanWorksheetTitle(matched);
      return {
        item: matched,
        title,
        abbr: getSupplementalAbbr(matched, title),
        tag: entry.tag,
        purpose: SCALE_GUIDE_MAP[matched.id]?.purpose || entry.fallbackPurpose,
        explainer: explainerByWorksheetId[matched.id] || null,
        draftCount: draftCountsByWorksheetId[matched.id] || 0,
      };
    }).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [itemById, explainerByWorksheetId, draftCountsByWorksheetId]);

  const titleMap = useMemo(() => {
    const map: Record<string, string> = {};
    items.forEach((it) => {
      map[it.id] = cleanWorksheetTitle(it);
    });
    return map;
  }, [items]);

  const showStarterStrip =
    !loading &&
    !error &&
    !keyword.trim() &&
    (audience === "all" || audience === "parent") &&
    starterCards.length > 0;

  const handleTopicJump = (topicKey: string) => {
    setActiveTopicKey(topicKey);
    if (typeof document === "undefined") return;
    const el = document.getElementById(`ac-group-section-${topicKey}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <CompanionShell title="支持性测评中心">
      <div className="ac-page">
        {/* 顶部下划线受众页签（layoutId 丝滑轨）+ 搜索框同行 + 主题快跳与校正后快捷入口 */}
        <section className="ac-toolbar" aria-label="测评分类筛选">
          <div className="ac-toolbar-primary">
            <div className="ac-scroll-strip-wrap">
              <div className="ac-aud-tabs" role="tablist" aria-label="按适用人群切换">
                {AUDIENCE_TABS.map((tab) => {
                  const active = audience === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`ac-aud-tab${active ? " is-active" : ""}`}
                      onClick={() => {
                        setAudience(tab.key);
                        setActiveTopicKey("");
                      }}
                    >
                      <span className="ac-aud-tab-text">
                        <span>{tab.label}</span>
                        <span className="ac-aud-count">
                          <SpringNumberTicker value={audienceCounts[tab.key]} />
                        </span>
                      </span>
                      {active ? (
                        <motion.span
                          layoutId="ac-aud-active-line"
                          className="ac-aud-tab-indicator"
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 360, damping: 32 }
                          }
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="ac-search-box">
              <span className="cp-sr-only">搜索量表名称、缩写或关注主题</span>
              <input
                type="search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜量表名、缩写或主题，如 PBA、焦虑"
              />
            </label>
          </div>

          <div className="ac-toolbar-secondary">
            {groupedSections.length > 1 ? (
              <div className="ac-scroll-strip-wrap ac-scroll-strip-wrap--topics">
                <div className="ac-topic-chips" role="navigation" aria-label="按主题快跳">
                  {groupedSections.map((group) => (
                    <button
                      key={group.key}
                      type="button"
                      className={`ac-topic-chip${activeTopicKey === group.key ? " is-active" : ""}`}
                      onClick={() => handleTopicJump(group.key)}
                    >
                      <span>{group.shortLabel}</span>
                      <span className="ac-topic-chip-count">{group.items.length}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <span className="cp-help ac-toolbar-match-count">
                当前显示 <SpringNumberTicker value={filteredItems.length} /> 份量表
              </span>
            )}

            <div className="ac-special-links">
              <AppLink className="ac-special-link is-explainer" to="/companion/courses">
                量表科普动画（24 支）
              </AppLink>
              <AppLink className="ac-special-link" to="/assessment/comprehensive">
                综合家长问卷
              </AppLink>
              <AppLink className="ac-special-link" to="/relationship-assessment">
                大学生关系探索
              </AppLink>
            </div>
          </div>
        </section>

        {/* 3 份家长最常测入门自评（去套娃白框 + 光学微倾手账卡 + SA-* 科普动画直达） */}
        {showStarterStrip ? (
          <section className="ac-starter ac-starter--flat" aria-labelledby="ac-starter-heading">
            <div className="ac-starter-head">
              <div className="ac-starter-title-block">
                <h2 id="ac-starter-heading">3 份家长最常测入门自评</h2>
                <InkBrushUnderline tone="celadon" className="ac-starter-brush" />
              </div>
              <p className="cp-help">不确定先测哪份？挑 1 份贴近眼下状态的自评，或先看 60 秒科普动画。</p>
            </div>
            <div className="ac-starter-grid">
              {starterCards.map(({ item, title, abbr, tag, purpose, explainer, draftCount }) => (
                <article
                  key={item.id}
                  className="ac-starter-card ac-starter-card--optical"
                  onPointerMove={(event) => {
                    if (event.pointerType === "mouse") {
                      updateOpticalSurface(event, 1.4);
                    }
                  }}
                  onPointerLeave={resetOpticalSurface}
                >
                  <div className="ac-starter-card-top">
                    <span className="ac-starter-badge">{tag}</span>
                    <span className="ac-starter-duration">
                      {item.question_count} 题 {estimateMinutes(item.question_count)}
                    </span>
                  </div>

                  <AppLink
                    to={`/assessment/play/${encodeURIComponent(item.id)}`}
                    className="ac-starter-main-link"
                  >
                    <div className="ac-starter-title-row">
                      <strong className="ac-starter-title">{title}</strong>
                      {abbr ? <span className="ac-abbr-badge">{abbr}</span> : null}
                    </div>
                    <p className="ac-starter-purpose">{purpose}</p>
                  </AppLink>

                  {draftCount > 0 ? (
                    <span className="ac-draft-pill cp-tabular">
                      继续上次作答（已答 {draftCount} / {item.question_count} 题）
                    </span>
                  ) : null}

                  <div className="ac-starter-foot">
                    <AppLink
                      to={`/assessment/play/${encodeURIComponent(item.id)}`}
                      className="ac-starter-cta"
                    >
                      {draftCount > 0 ? "继续作答 →" : "开始自评 →"}
                    </AppLink>
                    {explainer ? (
                      <AppLink
                        to={`/companion/courses?explainer=${encodeURIComponent(explainer.id)}`}
                        className="ac-explainer-pill"
                      >
                        约 {formatExplainerDuration(explainer.duration_sec)}科普动画
                      </AppLink>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        {/* 最近测评记录（已登录且有记录时展示） */}
        {userId && (resultsLoading || recentResults.length > 0) ? (
          <section className="ac-recent" aria-label="我的近期自评记录">
            <div className="ac-section-head">
              <h2>近期自评记录</h2>
              <span className="cp-help cp-tabular">
                共 <SpringNumberTicker value={recentResults.length} /> 条
              </span>
            </div>
            {resultsLoading ? (
              <p className="cp-help">正在读取你的近期记录…</p>
            ) : (
              <div className="ac-recent-list">
                {recentResults.map((rec) => (
                  <AppLink
                    key={rec.id}
                    to={`/assessment/results/${encodeURIComponent(rec.id)}`}
                    className="ac-recent-row"
                  >
                    <div className="ac-recent-main">
                      <strong>{rec.worksheet_title || titleMap[rec.worksheet_id] || "支持性自评记录"}</strong>
                      <span className="cp-tabular">{formatDate(rec.created_at)}</span>
                    </div>
                    <span className="ac-row-action">查看报告</span>
                  </AppLink>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {/* 主体量表目录（7 主题分类 + 1 句白话用途 + 20 份核心量表 SA-* 科普动画胶囊 + 本机续答标记） */}
        {loading ? (
          <section className="ac-state-box" aria-live="polite">
            <p>正在加载全部支持性测评量表…</p>
          </section>
        ) : error ? (
          <section className="ac-state-box" aria-live="polite">
            <p>{error}</p>
            <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadCatalog}>
              重新加载
            </button>
          </section>
        ) : groupedSections.length === 0 ? (
          <section className="ac-state-box" aria-live="polite">
            <p>没有找到匹配的量表，换个关键词或切换到「全部量表」试试。</p>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => {
                setKeyword("");
                setAudience("all");
                setActiveTopicKey("");
              }}
            >
              清空筛选
            </button>
          </section>
        ) : (
          <div className="ac-groups">
            {groupedSections.map((group) => (
              <section
                key={group.key}
                id={`ac-group-section-${group.key}`}
                className="ac-group"
                aria-labelledby={`ac-group-${group.key}`}
              >
                <div className="ac-group-head">
                  <div>
                    <h2 id={`ac-group-${group.key}`}>{group.label}</h2>
                    <p className="cp-help">{group.description}</p>
                  </div>
                  <span className="ac-group-count">{group.items.length} 份</span>
                </div>

                <div className="ac-list">
                  {group.items.map((item) => {
                    const isSensitive = Boolean(item.sensitive_category && item.sensitive_category !== "none");
                    const title = cleanWorksheetTitle(item);
                    const supplementalAbbr = getSupplementalAbbr(item, title);
                    const purpose = getScalePurpose(item);
                    const explainer = explainerByWorksheetId[item.id] || null;
                    const draftCount = draftCountsByWorksheetId[item.id] || 0;
                    return (
                      <div key={item.id} className="ac-item-row">
                        <AppLink
                          to={`/assessment/play/${encodeURIComponent(item.id)}`}
                          className="ac-item-main-link"
                        >
                          <div className="ac-item-info">
                            <div className="ac-item-title-line">
                              <strong className="ac-item-title">{title}</strong>
                              {supplementalAbbr ? (
                                <span className="ac-abbr-badge">{supplementalAbbr}</span>
                              ) : null}
                              {isSensitive ? (
                                <span className="ac-tag-soft">含情绪状态核查</span>
                              ) : null}
                              {draftCount > 0 ? (
                                <span className="ac-draft-pill cp-tabular">
                                  已答 {draftCount} / {item.question_count}
                                </span>
                              ) : null}
                            </div>
                            <p className="ac-item-purpose">{purpose}</p>
                            <div className="ac-item-meta">
                              <span>{AUDIENCE_LABELS[item.audience_class || ""] || item.category || "自助自评"}</span>
                              <span className="cp-tabular">{item.question_count} 题</span>
                              <span className="cp-tabular">{estimateMinutes(item.question_count)}</span>
                            </div>
                          </div>
                        </AppLink>

                        <div className="ac-item-actions">
                          {explainer ? (
                            <AppLink
                              to={`/companion/courses?explainer=${encodeURIComponent(explainer.id)}`}
                              className="ac-explainer-pill"
                            >
                              {formatExplainerDuration(explainer.duration_sec)}动画
                            </AppLink>
                          ) : null}
                          <AppLink
                            to={`/assessment/play/${encodeURIComponent(item.id)}`}
                            className="ac-item-cta-link"
                          >
                            {draftCount > 0 ? "继续作答" : "开始自评"}
                          </AppLink>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        <footer className="ac-disclaimer">
          <p>
            {boundaryNotice ||
              "全部自评量表仅用于日常自我观察、情绪梳理与练习参考，不替代医院精神心理科临床诊断或治疗。"}
          </p>
        </footer>
      </div>
    </CompanionShell>
  );
}

function AssessmentPlayView({
  worksheetId,
  userId,
}: {
  worksheetId: string;
  userId: string;
}) {
  const reducedMotion = prefersReducedMotion();
  const [worksheet, setWorksheet] = useState<AssessmentWorksheetDetail | null>(null);
  const [explainer, setExplainer] = useState<ScaleExplainerItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [viewMode, setViewMode] = useState<"focus" | "all">("focus");
  const [jumpOpen, setJumpOpen] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [minorGuardianChecked, setMinorGuardianChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const key = useMemo(() => draftKey(userId, worksheetId), [userId, worksheetId]);
  const submissionIdRef = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setSubmitError("");
    setCurrentIdx(0);
    setJumpOpen(false);
    setMinorGuardianChecked(false);
    setExplainer(null);
    submissionIdRef.current = "";

    Promise.all([
      getAssessmentWorksheet(worksheetId),
      listScaleExplainers(worksheetId).catch(() => ({ explainers: [] as ScaleExplainerItem[] })),
    ])
      .then(([detail, expRes]) => {
        if (cancelled) return;
        setWorksheet(detail);
        const matched = (expRes.explainers || []).find((e) =>
          Array.isArray(e.worksheet_ids) ? e.worksheet_ids.includes(worksheetId) : false,
        ) || expRes.explainers?.[0] || null;
        setExplainer(matched);
        const restored = readDraft(key);
        setAnswers(restored);
        const firstEmpty = (detail.questions || []).findIndex(
          (q) => !String(restored[q.id] || "").trim(),
        );
        if (firstEmpty >= 0) setCurrentIdx(firstEmpty);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "未能加载这份量表，请稍后重试。");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [worksheetId, key]);

  const questions = worksheet?.questions || [];
  const totalCount = questions.length;
  const requiredQuestions = useMemo(
    () => questions.filter((q) => q.required !== false),
    [questions],
  );
  const answeredCount = useMemo(
    () => questions.filter((q) => String(answers[q.id] || "").trim() !== "").length,
    [questions, answers],
  );
  const missingRequired = useMemo(
    () => requiredQuestions.filter((q) => String(answers[q.id] || "").trim() === ""),
    [requiredQuestions, answers],
  );
  const isStudentWorksheet = worksheet?.audience_class === "student";
  const progressPct = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;

  const updateAnswer = useCallback(
    (questionId: string, value: string, autoNext = false) => {
      setAnswers((prev) => {
        const next = { ...prev, [questionId]: value };
        writeDraft(key, next);
        return next;
      });
      setSubmitError("");
      if (autoNext && viewMode === "focus" && currentIdx < totalCount - 1) {
        window.setTimeout(() => {
          setCurrentIdx((idx) => Math.min(totalCount - 1, idx + 1));
        }, 140);
      }
    },
    [key, viewMode, currentIdx, totalCount],
  );

  const currentQuestion = questions[currentIdx];

  // Keyboard shortcuts for desktop focus mode (1-9 option pick, ArrowLeft/ArrowRight nav)
  useEffect(() => {
    if (viewMode !== "focus" || !currentQuestion || loading || submitting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO" || target?.isContentEditable) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowLeft" && currentIdx > 0) {
        event.preventDefault();
        setCurrentIdx((i) => Math.max(0, i - 1));
      } else if (event.key === "ArrowRight" && currentIdx < totalCount - 1) {
        event.preventDefault();
        setCurrentIdx((i) => Math.min(totalCount - 1, i + 1));
      } else if (/^[1-9]$/.test(event.key) && currentQuestion.options && currentQuestion.options.length > 0) {
        const optIdx = Number(event.key) - 1;
        const picked = currentQuestion.options[optIdx];
        if (picked) {
          event.preventDefault();
          updateAnswer(currentQuestion.id, String(picked.value), true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode, currentQuestion, currentIdx, totalCount, loading, submitting, updateAnswer]);

  function handleJumpToQuestion(idx: number) {
    setCurrentIdx(idx);
    if (viewMode === "all" && typeof document !== "undefined") {
      const target = document.getElementById(`ac-all-q-${idx}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  async function handleSubmit() {
    if (!worksheet || submitting) return;
    if (missingRequired.length > 0) {
      const firstMissingIdx = questions.findIndex((q) => q.id === missingRequired[0].id);
      if (firstMissingIdx >= 0) handleJumpToQuestion(firstMissingIdx);
      setSubmitError(`还有 ${missingRequired.length} 道必答题未填写，已定位到下一道待答题。`);
      return;
    }
    if (isStudentWorksheet && !minorGuardianChecked) {
      setSubmitError("填写学生自助量表前，请先确认下方年龄与监护人知情说明。");
      return;
    }
    if (!userId) {
      writeDraft(key, answers);
      const nextUrl = `/assessment/play/${encodeURIComponent(worksheetId)}`;
      navigate(`/login?next=${encodeURIComponent(nextUrl)}`);
      return;
    }

    setSubmitting(true);
    setSubmitError("");
    if (!submissionIdRef.current) {
      submissionIdRef.current = `web-assess-${worksheetId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    const payloadAnswers = questions
      .filter((q) => String(answers[q.id] || "").trim() !== "")
      .map((q) => ({
        question_id: q.id,
        value: String(answers[q.id]).trim(),
      }));

    try {
      const result = await submitAssessmentWorksheet({
        worksheet_id: worksheet.id,
        answers: payloadAnswers,
        client_submission_id: submissionIdRef.current,
      });
      clearDraft(key);
      navigate(`/assessment/results/${encodeURIComponent(result.id)}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "提交失败，草稿已保留在本机，请稍后重试。");
      setSubmitting(false);
    }
  }

  const playTitle = worksheet ? cleanWorksheetTitle(worksheet) : "支持性测评";
  const playAbbr = worksheet ? getSupplementalAbbr(worksheet, playTitle) : "";
  const isFocusLastQuestion = viewMode === "focus" && totalCount > 0 && currentIdx === totalCount - 1;
  const showBottomSubmitButton =
    viewMode === "all" || (!isFocusLastQuestion && missingRequired.length === 0 && answeredCount > 0);

  return (
    <CompanionShell
      title={playAbbr ? `${playTitle}（${playAbbr}）` : playTitle}
      subtitle={
        worksheet
          ? `${AUDIENCE_LABELS[worksheet.audience_class || ""] || "自助自评"}，共 ${totalCount} 题，${estimateMinutes(totalCount)}`
          : undefined
      }
      headerActions={
        <AppLink to="/assessment" className="cp-btn cp-btn-outline cp-btn-sm">
          返回量表目录
        </AppLink>
      }
    >
      <div className="ac-play-shell">
        {loading ? (
          <section className="ac-state-box">
            <p>正在加载题目…</p>
          </section>
        ) : error || !worksheet ? (
          <section className="ac-state-box">
            <p>{error || "未找到该量表。"}</p>
            <AppLink to="/assessment" className="cp-btn cp-btn-secondary cp-btn-sm">
              回到量表目录
            </AppLink>
          </section>
        ) : (
          <>
            {/* 顶部精简指导语 + 动态计数进度条 + layoutId 模式切换 + 默认折叠的题号快跳 */}
            <section className="ac-play-header" aria-label="作答指导与进度控制">
              {worksheet.instructions ? (
                <p className="ac-play-instructions">{worksheet.instructions}</p>
              ) : null}

              <div className="ac-progress-row">
                <div
                  className="ac-progress-track"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPct}
                >
                  <div className="ac-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
                <span className="ac-progress-meta">
                  已答 <SpringNumberTicker value={answeredCount} /> / {totalCount} 题
                </span>
                <div className="ac-mode-switch ac-mode-switch--morph" role="group" aria-label="切换作答模式">
                  {(
                    [
                      { id: "focus", label: "逐题专注" },
                      { id: "all", label: "全部题目" },
                    ] as const
                  ).map((mode) => {
                    const active = viewMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        aria-pressed={active}
                        className={`ac-mode-btn${active ? " is-active" : ""}`}
                        onClick={() => setViewMode(mode.id)}
                      >
                        {active ? (
                          <motion.span
                            layoutId="ac-mode-pill"
                            className="ac-mode-pill-bg"
                            transition={
                              reducedMotion
                                ? { duration: 0 }
                                : { type: "spring", stiffness: 350, damping: 30 }
                            }
                          />
                        ) : null}
                        <span className="ac-mode-btn-label">{mode.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {totalCount >= 10 ? (
                <div className="ac-q-jump-wrap" aria-label="题目快捷跳转">
                  <button
                    type="button"
                    className="ac-q-jump-toggle"
                    aria-expanded={jumpOpen}
                    onClick={() => setJumpOpen((prev) => !prev)}
                  >
                    <span className="ac-q-jump-label">
                      题号快跳（当前第 {currentIdx + 1} 题，已答 {answeredCount} / {totalCount}）
                    </span>
                    <span className="ac-q-jump-toggle-action">
                      {jumpOpen ? "收起题号" : "展开全部题号"}
                    </span>
                  </button>

                  {jumpOpen ? (
                    <div className="ac-q-jump-drawer">
                      <div className="ac-q-jump-legend">
                        <span className="ac-q-dot is-current" aria-hidden="true" />
                        当前
                        <span className="ac-q-dot is-done" aria-hidden="true" />
                        已答
                        <span className="ac-q-dot" aria-hidden="true" />
                        待答
                      </div>
                      <div className="ac-q-jump-strip">
                        {questions.map((q, idx) => {
                          const isAnswered = String(answers[q.id] || "").trim() !== "";
                          const isCurrent = viewMode === "focus" && currentIdx === idx;
                          return (
                            <button
                              key={q.id}
                              type="button"
                              className={`ac-q-jump-btn${isCurrent ? " is-current" : isAnswered ? " is-answered" : ""}`}
                              aria-label={`第 ${idx + 1} 题，${isAnswered ? "已答" : "未答"}`}
                              aria-current={isCurrent ? "step" : undefined}
                              onClick={() => handleJumpToQuestion(idx)}
                            >
                              {idx + 1}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* 测前三句导览与页内 16:9 科普动画（默认收起，不挤占首屏作答） */}
            {explainer ? <ScaleExplainerPreGuide explainer={explainer} mode="pretest" /> : null}

            {/* 学生自助未满 14 周岁监护同意守卫 */}
            {isStudentWorksheet ? (
              <section className="ac-minor-guard" aria-label="未成年人参与与监护知情确认">
                <label className="ac-minor-check">
                  <input
                    type="checkbox"
                    checked={minorGuardianChecked}
                    onChange={(e) => {
                      setMinorGuardianChecked(e.target.checked);
                      setSubmitError("");
                    }}
                  />
                  <span>
                    我已了解本自评仅作学习与情绪自我观察参考；如填写者未满 14 周岁，须由监护人知情同意并在监护人知晓下使用。
                  </span>
                </label>
              </section>
            ) : null}

            {/* 题目主体（完整保留原始计分选项文案） */}
            {viewMode === "focus" && currentQuestion ? (
              <AnimatePresence mode="wait" initial={false}>
                <motion.section
                  key={currentQuestion.id}
                  className="ac-focus-card"
                  aria-label={`第 ${currentIdx + 1} 题`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reducedMotion ? { opacity: 1 } : { opacity: 0, x: -6 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="ac-q-meta">
                    <span className="cp-tabular">
                      第 <SpringNumberTicker value={currentIdx + 1} /> 题 / 共 {totalCount} 题
                    </span>
                    <span className="ac-q-meta-right">
                      {currentQuestion.required === false ? <span>选填</span> : null}
                      {currentQuestion.options && currentQuestion.options.length > 0 && currentQuestion.options.length <= 9 ? (
                        <span className="ac-kbd-hint">支持数字键 1–{currentQuestion.options.length} 选答</span>
                      ) : null}
                    </span>
                  </div>
                  <h2 className="ac-q-prompt">{currentQuestion.prompt}</h2>
                  <QuestionInput
                    question={currentQuestion}
                    value={answers[currentQuestion.id] || ""}
                    onChange={(val, autoNext) => updateAnswer(currentQuestion.id, val, autoNext)}
                  />
                  <div className="ac-focus-nav">
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      disabled={currentIdx === 0}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    >
                      上一题
                    </button>
                    {currentIdx < totalCount - 1 ? (
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                        onClick={() => setCurrentIdx((i) => Math.min(totalCount - 1, i + 1))}
                      >
                        下一题
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="cp-btn cp-btn-primary"
                        disabled={submitting}
                        onClick={() => {
                          void handleSubmit();
                        }}
                      >
                        {submitting
                          ? "正在生成解读报告…"
                          : userId
                            ? "提交并查看解读报告"
                            : "登录后提交并查看报告"}
                      </button>
                    )}
                  </div>
                </motion.section>
              </AnimatePresence>
            ) : (
              <div className="ac-all-list">
                {questions.map((q, idx) => (
                  <section key={q.id} id={`ac-all-q-${idx}`} className="ac-q-block">
                    <div className="ac-q-meta">
                      <span className="cp-tabular">第 {idx + 1} 题</span>
                      {q.required === false ? <span>选填</span> : null}
                    </div>
                    <h3 className="ac-q-prompt-sm">{q.prompt}</h3>
                    <QuestionInput
                      question={q}
                      value={answers[q.id] || ""}
                      onChange={(val) => updateAnswer(q.id, val, false)}
                    />
                  </section>
                ))}
              </div>
            )}

            {submitError ? (
              <p className="ac-error-banner" role="alert">
                {submitError}
              </p>
            ) : null}

            {/* 底部边界与提交栏（逐题末题不重复渲染第二个实心主按钮） */}
            <section className="ac-submit-bar">
              <div className="ac-submit-note">
                <p>草稿自动保存在本机。结果仅用于自我观察与练习参考，不替代医学诊断。</p>
                {!userId ? (
                  <p className="cp-help">未登录可先完整作答，点击提交时登录即可保存并生成专属维度解读报告。</p>
                ) : null}
              </div>
              {showBottomSubmitButton ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-primary"
                  disabled={submitting}
                  onClick={() => {
                    void handleSubmit();
                  }}
                >
                  {submitting
                    ? "正在生成解读报告…"
                    : userId
                      ? "提交并查看解读报告"
                      : "登录后提交并查看报告"}
                </button>
              ) : null}
            </section>
          </>
        )}
      </div>
    </CompanionShell>
  );
}

function QuestionInput({
  question,
  value,
  onChange,
}: {
  question: AssessmentWorksheetDetail["questions"][number];
  value: string;
  onChange: (value: string, autoNext: boolean) => void;
}) {
  const options = question.options || [];
  if (options.length > 0) {
    return (
      <div className="ac-option-list" role="radiogroup" aria-label={question.prompt}>
        {options.map((opt) => {
          const active = String(value) === String(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`ac-option-btn${active ? " is-active" : ""}`}
              onClick={() => onChange(String(opt.value), true)}
            >
              <span className="ac-option-dot" aria-hidden="true" />
              <span className="ac-option-label">{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  if (question.type === "textarea") {
    return (
      <textarea
        className="ac-text-input"
        rows={3}
        maxLength={question.max_length || 300}
        value={value}
        onChange={(e) => onChange(e.target.value, false)}
        placeholder="用简短一两句写下你的真实想法即可…"
      />
    );
  }

  return (
    <input
      type="text"
      className="ac-text-input"
      maxLength={question.max_length || 160}
      value={value}
      onChange={(e) => onChange(e.target.value, false)}
      placeholder="输入简短回答…"
    />
  );
}

function AssessmentHistorySection({
  history,
  loading,
  currentResultId,
  dimensionLabelMap,
}: {
  history: AssessmentHistoryResponse | null;
  loading: boolean;
  currentResultId: string;
  dimensionLabelMap: Record<string, string>;
}) {
  const points = history?.points || [];
  const count = history?.count ?? points.length;

  const chartPoints = useMemo(() => {
    const scored = points
      .map((pt, idx) => ({
        point: pt,
        idx,
        value: typeof pt.total_score === "number" && Number.isFinite(pt.total_score) ? pt.total_score : null,
      }))
      .filter((entry): entry is { point: AssessmentHistoryPoint; idx: number; value: number } => entry.value !== null);
    if (scored.length < 2) return null;

    const values = scored.map((s) => s.value);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const pad = maxVal === minVal ? Math.max(1, Math.abs(maxVal) * 0.15) : (maxVal - minVal) * 0.18;
    const yMin = minVal - pad;
    const yMax = maxVal + pad;

    const width = 560;
    const height = 168;
    const padX = 36;
    const padTop = 26;
    const padBottom = 30;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;

    const coords = scored.map((entry, i) => {
      const x = scored.length === 1 ? padX + plotW / 2 : padX + (i / (scored.length - 1)) * plotW;
      const ratio = yMax > yMin ? (entry.value - yMin) / (yMax - yMin) : 0.5;
      const y = padTop + plotH - ratio * plotH;
      return { ...entry, x, y };
    });

    return { width, height, padX, padTop, padBottom, coords };
  }, [points]);

  const activePoint = useMemo(
    () => points.find((pt) => pt.id === currentResultId) || points[points.length - 1] || null,
    [points, currentResultId],
  );

  const activeDimDeltas = useMemo(() => {
    if (!activePoint || !activePoint.comparable_to_previous || !activePoint.dimension_deltas) return [];
    return Object.entries(activePoint.dimension_deltas).map(([key, delta]) => {
      const ptDim = (activePoint.dimensions || []).find((d) => d.key === key || d.dimension === key || d.label === key);
      const label =
        dimensionLabelMap[key] ||
        ptDim?.label ||
        ptDim?.name ||
        (/^[\x00-\x7F]+$/.test(key) ? "子维度" : key);
      return { key, label, delta };
    });
  }, [activePoint, dimensionLabelMap]);

  const hasVersionBreak = useMemo(
    () => points.some((pt, i) => i > 0 && !pt.comparable_to_previous),
    [points],
  );

  const tableRows = useMemo(() => {
    return points
      .map((pt, chronologicalIndex) => ({ pt, chronologicalIndex }))
      .reverse();
  }, [points]);

  return (
    <section className="ac-result-section" aria-label="同量表历次记录纵向对比">
      <div className="ac-history-head">
        <h2>与历次对比</h2>
        {!loading && count >= 2 ? (
          <div className="ac-history-badges">
            <span className="ac-history-chip cp-tabular">共 {count} 次记录</span>
            <span className="ac-history-chip cp-tabular">可比对间隔 {history?.comparable_pairs ?? 0} 组</span>
            {activePoint && activePoint.comparable_to_previous && typeof activePoint.total_delta === "number" ? (
              <span className="ac-history-chip is-delta cp-tabular">
                较上次总分 {formatSignedDelta(activePoint.total_delta)}
              </span>
            ) : activePoint && points.indexOf(activePoint) > 0 && !activePoint.comparable_to_previous ? (
              <span className="ac-history-chip is-version-note">版本变更，开启新基线</span>
            ) : null}
          </div>
        ) : null}
      </div>

      {loading ? (
        <p className="cp-help">正在加载这份量表的历次记录…</p>
      ) : count <= 1 ? (
        <div className="ac-history-baseline">
          <p className="ac-history-baseline-title">已保存为当前基线（第 1 次记录）</p>
          <p className="cp-help">
            间隔 2 至 4 周后再次完成同一量表，这里会自动绘制总分变化趋势并展示各维度较上次的对照数据。
          </p>
        </div>
      ) : (
        <div className="ac-history-body">
          {chartPoints ? (
            <div className="ac-history-chart-wrap s17-daily-history-chart">
              {hasVersionBreak ? (
                <div className="s17-daily-version-bar" role="note">
                  <span className="s17-daily-version-chip">跨版本并列参考</span>
                  <span className="cp-help">
                    量表题项或计分版本调整处保持断线留白，不跨版本连线或加减比较。
                  </span>
                </div>
              ) : null}
              <svg
                className="ac-history-svg"
                viewBox={`0 0 ${chartPoints.width} ${chartPoints.height}`}
                role="img"
                aria-label={`最近 ${chartPoints.coords.length} 次自评总分变化折线图`}
              >
                <line
                  x1={chartPoints.padX}
                  y1={chartPoints.padTop}
                  x2={chartPoints.width - chartPoints.padX}
                  y2={chartPoints.padTop}
                  className="ac-chart-grid"
                />
                <line
                  x1={chartPoints.padX}
                  y1={chartPoints.height - chartPoints.padBottom}
                  x2={chartPoints.width - chartPoints.padX}
                  y2={chartPoints.height - chartPoints.padBottom}
                  className="ac-chart-grid"
                />
                {/* 仅在同版本相邻点之间连线；跨版本保持完全断开，并列纵线留白分隔 */}
                {chartPoints.coords.map((curr, i) => {
                  if (i === 0) return null;
                  const prev = chartPoints.coords[i - 1];
                  if (!curr.point.comparable_to_previous) {
                    const midX = Math.round(((prev.x + curr.x) / 2) * 10) / 10;
                    return (
                      <g key={`vbreak-${curr.point.id}`} aria-hidden="true">
                        <line
                          x1={midX}
                          y1={chartPoints.padTop - 4}
                          x2={midX}
                          y2={chartPoints.height - chartPoints.padBottom + 4}
                          className="s17-daily-chart-vbreak"
                        />
                      </g>
                    );
                  }
                  return (
                    <line
                      key={`seg-${curr.point.id}`}
                      x1={prev.x}
                      y1={prev.y}
                      x2={curr.x}
                      y2={curr.y}
                      className="ac-chart-line"
                    />
                  );
                })}
                {chartPoints.coords.map((pt) => {
                  const isCurrent = pt.point.id === currentResultId;
                  return (
                    <g key={pt.point.id}>
                      {isCurrent ? (
                        <circle cx={pt.x} cy={pt.y} r={9} className="ac-chart-halo" />
                      ) : null}
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isCurrent ? 5 : 4}
                        className={isCurrent ? "ac-chart-dot is-current" : "ac-chart-dot"}
                      />
                      <text
                        x={pt.x}
                        y={pt.y - 11}
                        textAnchor="middle"
                        className="ac-chart-val"
                      >
                        {formatNumericValue(pt.value)}
                      </text>
                      <text
                        x={pt.x}
                        y={chartPoints.height - 9}
                        textAnchor="middle"
                        className="ac-chart-date"
                      >
                        {formatShortDate(pt.point.created_at)}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {hasVersionBreak ? (
                <p className="cp-help ac-chart-footnote">
                  纵线留白处表示量表题项或计分版本有调整，新旧版本并列留存，不跨版本连线或直接做加减比较。
                </p>
              ) : null}
            </div>
          ) : null}

          {activeDimDeltas.length > 0 ? (
            <div className="ac-history-dim-deltas" aria-label="本次各维度较上次变化">
              <span className="ac-history-subhead">各维度较上次变化</span>
              <div className="ac-history-delta-grid">
                {activeDimDeltas.map((entry) => (
                  <div key={entry.key} className="ac-history-delta-pill">
                    <span className="ac-history-delta-name">{entry.label}</span>
                    <strong className="ac-history-delta-num cp-tabular">
                      {formatSignedDelta(entry.delta)}
                    </strong>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="ac-history-table-wrap">
            <table className="ac-history-table">
              <thead>
                <tr>
                  <th scope="col">记录时间</th>
                  <th scope="col">总分</th>
                  <th scope="col">较上次变化</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map(({ pt, chronologicalIndex }) => {
                  const isCurrent = pt.id === currentResultId;
                  const isBaseline = chronologicalIndex === 0;
                  const showBreakBelow = chronologicalIndex > 0 && !pt.comparable_to_previous;
                  return (
                    <React.Fragment key={pt.id}>
                      <tr className={isCurrent ? "is-current" : undefined}>
                        <td className="cp-tabular">
                          <span>{formatDate(pt.created_at)}</span>
                          {isCurrent ? <span className="ac-history-current-tag">当前</span> : null}
                        </td>
                        <td className="cp-tabular ac-history-score-cell">
                          {formatNumericValue(pt.total_score)}
                        </td>
                        <td className="cp-tabular">
                          {isBaseline ? (
                            <span className="ac-history-muted">首次基线</span>
                          ) : !pt.comparable_to_previous ? (
                            <span className="ac-history-version-tag">版本变更，不跨版比较</span>
                          ) : typeof pt.total_delta === "number" ? (
                            <span className="ac-history-delta-inline">
                              {formatSignedDelta(pt.total_delta)}
                            </span>
                          ) : (
                            <span className="ac-history-muted">已记录</span>
                          )}
                        </td>
                        <td>
                          {isCurrent ? (
                            <span className="ac-history-muted">正在查看</span>
                          ) : (
                            <AppLink
                              to={`/assessment/results/${encodeURIComponent(pt.id)}`}
                              className="ac-history-link"
                            >
                              查看该次
                            </AppLink>
                          )}
                        </td>
                      </tr>
                      {showBreakBelow ? (
                        <tr className="s17-daily-version-divider-row">
                          <td colSpan={4}>
                            <div className="s17-daily-version-divider">
                              <span className="s17-daily-version-chip">跨版本并列参考</span>
                              <span className="cp-help">以下为调整前版本记录，仅并列参考，不做跨版加减比较</span>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function AssessmentResultView({
  resultId,
  userId,
}: {
  resultId: string;
  userId: string;
}) {
  const [result, setResult] = useState<AssessmentResultDetail | null>(null);
  const [history, setHistory] = useState<AssessmentHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [cardsMap, setCardsMap] = useState<Record<string, TrainingCardItem>>({});
  const [explainer, setExplainer] = useState<ScaleExplainerItem | null>(null);
  const [knowledgeMap, setKnowledgeMap] = useState<Record<string, KnowledgeCardItem>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const reportShellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      setHistory(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    setHistory(null);
    setExplainer(null);
    Promise.all([
      getMyAssessmentResult(resultId),
      listTrainingCards().catch(() => ({ items: [] as TrainingCardItem[] })),
      getContentLibrary().catch(() => null),
    ])
      .then(([res, cardsRes, libraryRes]) => {
        if (cancelled) return;
        setResult(res);
        const embeddedHistory = (res as AssessmentResultDetail & { history?: AssessmentHistoryResponse }).history;
        if (embeddedHistory) {
          setHistory(embeddedHistory);
        }
        const map: Record<string, TrainingCardItem> = {};
        (cardsRes.items || []).forEach((c) => {
          map[c.id] = c;
        });
        setCardsMap(map);

        const kMap: Record<string, KnowledgeCardItem> = {};
        (libraryRes?.knowledge_cards || []).forEach((kc) => {
          if (kc?.id) kMap[kc.id] = kc;
        });
        setKnowledgeMap(kMap);
        setLoading(false);

        if (res.worksheet_id) {
          setHistoryLoading(!embeddedHistory);
          getAssessmentResultHistory(res.worksheet_id, 20)
            .then((histRes) => {
              if (!cancelled) {
                setHistory(histRes);
                setHistoryLoading(false);
              }
            })
            .catch(() => {
              if (!cancelled) {
                setHistoryLoading(false);
              }
            });

          listScaleExplainers(res.worksheet_id)
            .then((expRes) => {
              if (cancelled) return;
              const matched =
                (expRes.explainers || []).find((e) =>
                  Array.isArray(e.worksheet_ids) ? e.worksheet_ids.includes(res.worksheet_id) : false,
                ) ||
                expRes.explainers?.[0] ||
                null;
              setExplainer(matched);
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "读取测评报告失败，请稍后重试。");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resultId, userId]);

  const dimensions = result?.scores?.dimensions || [];
  const guides = normalizeDimensionGuides(result?.dimension_guides);
  const risk = result?.risk || result?.scores?.risk || null;
  const isHighRisk = Boolean(
    risk && (risk.risk_level === "high" || risk.requires_review || risk.safety_route === "crisis"),
  );
  const recommendedCardIds =
    isHighRisk || risk?.allow_recommended_training_cards === false
      ? []
      : result?.recommended_card_ids || [];

  const relatedKnowledgeCards = useMemo<RelatedKnowledgeLink[]>(() => {
    if (!explainer?.related_cards?.length) return [];
    return explainer.related_cards
      .map((cardId) => {
        const matched = knowledgeMap[cardId];
        if (!matched?.title) return null;
        return { id: matched.id, title: matched.title };
      })
      .filter((entry): entry is RelatedKnowledgeLink => entry !== null);
  }, [explainer, knowledgeMap]);

  const dimensionLabelMap = useMemo(() => {
    const map: Record<string, string> = {};
    dimensions.forEach((dim) => {
      const label = dim.label || dim.name || "";
      if (label) {
        if (dim.key) map[dim.key] = label;
        if (dim.dimension) map[dim.dimension] = label;
        map[label] = label;
      }
    });
    guides.forEach((g) => {
      const label = g.label || "";
      if (label) {
        if (g.key && !map[g.key]) map[g.key] = label;
        if (g.dimension && !map[g.dimension]) map[g.dimension] = label;
      }
    });
    return map;
  }, [dimensions, guides]);

  return (
    <CompanionShell
      title={result?.worksheet_title || "支持性自评解读"}
      subtitle={result?.created_at ? `完成于 ${formatDate(result.created_at)}` : undefined}
      requireAuth
      disableEffects={isHighRisk}
      authPromptTitle="登录后查看你的专属自评报告"
      headerActions={
        <AppLink to="/assessment" className="cp-btn cp-btn-outline cp-btn-sm">
          返回量表目录
        </AppLink>
      }
    >
      <div ref={reportShellRef} className="ac-result-shell">
        {!loading && result && !isHighRisk ? <ArticleReadingRibbon targetRef={reportShellRef} /> : null}

        {loading ? (
          <section className="ac-state-box">
            <p>正在生成维度解读…</p>
          </section>
        ) : error || !result ? (
          <section className="ac-state-box">
            <p>{error || "未找到这条自评记录。"}</p>
            <AppLink to="/assessment" className="cp-btn cp-btn-secondary cp-btn-sm">
              回到量表目录
            </AppLink>
          </section>
        ) : (
          <>
            {isHighRisk ? (
              <section className="ac-risk-banner" role="alert">
                <h2>此刻安全与情绪稳住最重要</h2>
                <p>
                  {risk?.participant_message ||
                    "你的作答显示近期承受了较高的情绪压力。不必勉强继续做练习，请先照顾好身体与呼吸，必要时联系可信赖的家人或拨打官方求助热线。"}
                </p>
                <div className="cp-row">
                  <AppLink to="/emergency" className="cp-btn cp-btn-primary">
                    打开紧急求助（12356 / 120 / 110 / 12338）
                  </AppLink>
                </div>
              </section>
            ) : null}

            <section className="ac-result-summary">
              <div className="ac-starter-title-block">
                <h2>整体观察摘要</h2>
                {!isHighRisk ? <InkBrushUnderline tone="celadon" className="ac-starter-brush" /> : null}
              </div>
              <p className="ac-summary-text">
                {result.result_summary || "本次自评已保存。下方维度结果仅用于了解近期状态分布，不构成医学诊断。"}
              </p>
              {result.score_reporting_notice ? (
                <p className="cp-help">{result.score_reporting_notice}</p>
              ) : null}
            </section>

            {dimensions.length > 0 ? (
              <section className="ac-result-section" aria-label="各维度分值分布">
                <h2>各维度分布</h2>
                <div className="ac-dim-list">
                  {dimensions.map((dim, idx) => {
                    const isRawCode = (s: string) => /^[A-Za-z0-9_.\-\s]+$/.test(s);
                    const primaryLabel = (dim.label || dim.name || "").trim();
                    const secondaryDim = (dim.dimension || "").trim();
                    const label =
                      primaryLabel ||
                      (secondaryDim && !isRawCode(secondaryDim) ? secondaryDim : "") ||
                      `维度 ${idx + 1}`;
                    const { pct, displayVal, rangeText } = computeBarPercent(dim);
                    const matchedGuide = guides.find(
                      (g) =>
                        (g.key && (g.key === dim.key || g.key === dim.dimension)) ||
                        (g.dimension && g.dimension === dim.dimension) ||
                        (g.label && g.label === label),
                    );
                    return (
                      <article key={`${label}-${idx}`} className="ac-dim-row">
                        <div className="ac-dim-head">
                          <strong>{label}</strong>
                          <span className="ac-dim-score">
                            {displayVal}
                            {dim.band_label ? `（${dim.band_label}）` : ""}
                          </span>
                        </div>
                        <div className="ac-dim-bar-track" aria-hidden="true">
                          <div className="ac-dim-bar-mid" />
                          <div className="ac-dim-bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="ac-dim-range cp-tabular">{rangeText}</span>
                        {matchedGuide?.meaning || matchedGuide?.explanation || dim.summary ? (
                          <p className="ac-dim-guide">
                            {matchedGuide?.meaning || matchedGuide?.explanation || dim.summary}
                          </p>
                        ) : null}
                        {matchedGuide?.suggestion || matchedGuide?.next_step ? (
                          <p className="ac-dim-tip">
                            可试的一小步：{matchedGuide.suggestion || matchedGuide.next_step}
                          </p>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* 同量表历次记录纵向对比 */}
            <AssessmentHistorySection
              history={history}
              loading={historyLoading}
              currentResultId={result.id}
              dimensionLabelMap={dimensionLabelMap}
            />

            {/* 非高危态：挂接量表科普动画与延伸精读知识卡 */}
            {!isHighRisk && explainer ? (
              <ScaleExplainerPreGuide
                explainer={explainer}
                mode="result"
                relatedKnowledgeCards={relatedKnowledgeCards}
              />
            ) : null}

            {recommendedCardIds.length > 0 ? (
              <section className="ac-result-section" aria-label="为你匹配的练习卡">
                <h2>可以顺手试的一张练习卡</h2>
                <div className="ac-rec-grid">
                  {recommendedCardIds.slice(0, 4).map((cardId) => {
                    const card = cardsMap[cardId];
                    return (
                      <AppLink
                        key={cardId}
                        to={`/companion/training?card_id=${encodeURIComponent(cardId)}`}
                        className="ac-rec-card"
                      >
                        <strong>{card?.user_facing_title || card?.title || "支持性练习卡"}</strong>
                        {card?.purpose ? <p>{card.purpose}</p> : null}
                        <span className="ac-item-cta">去练这张卡</span>
                      </AppLink>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <div className="ac-result-actions">
              <AppLink
                to={`/assessment/play/${encodeURIComponent(result.worksheet_id)}`}
                className="cp-btn cp-btn-secondary"
              >
                再次自评
              </AppLink>
              <AppLink to="/assessment" className="cp-btn cp-btn-outline">
                浏览其他量表
              </AppLink>
            </div>

            <footer className="ac-disclaimer">
              <p>
                {result.result_disclaimer ||
                  result.boundary_notice ||
                  "本结果仅用于日常自我观察与练习参考，不替代医院精神心理科诊断、治疗或危机干预。"}
              </p>
            </footer>
          </>
        )}
      </div>
    </CompanionShell>
  );
}
