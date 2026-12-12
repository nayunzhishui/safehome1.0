// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 特异性专题单源注册表与可审计静态桥接引擎：
// 1. 统一维护《松动完美》4 周节奏与两大全员可见专题分区（养育与家庭专题 / 自我关怀与成长专题）；
// 2. 首页单卡与桥接规则严格遵循 pending_clinical_review 临床门控及高危硬熔断，零黑盒推断。

const { canShowPendingClinicalContent } = require("./perfectionismFlow");
const triageBundle = require("./generatedTriageClusters");

const PROGRAM_LIST_URL = "/subpackages/tools/pages/program-list/index";

const FLAGSHIP_WEEKS = [
  { num: "01", workshop: "referee", title: "看见耳边裁判", note: "把一次具体疏漏与“我不够好”的自我攻击拆开" },
  { num: "02", workshop: "pie", title: "拓宽价值篮子", note: "把自我价值从作业与考分里慢慢松开几格" },
  { num: "03", workshop: "experiment", title: "留白微实验", note: "挑一件低后果小事，允许留一点小瑕疵" },
  { num: "04", workshop: "up", title: "温和修复关系", note: "用三句话真诚修复替代深夜反复自责反刍" },
];

const FLAGSHIP_SPECIALTY = {
  id: "parenting_perfectionism",
  groupId: "parenting",
  title: "《松动完美》4 周自助陪伴专题",
  shortTitle: "松动完美",
  kicker: "适合高投入易自责家长的 4 周专题",
  badge: "养育旗舰",
  stampText: "4周专题",
  fitFor: "面向在作业、作息或情绪失控后容易陷入自责的家长",
  duration: "共 4 周节奏，每次 3–10 分钟",
  topicUrl: "/pages/hot-topics/index?tab=topic&mode=standalone",
  selfCheckUrl: "/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check",
  workshopUrl: "/subpackages/workshops/pages/workshop-hub/index",
  url: "/pages/hot-topics/index?tab=topic&mode=standalone",
  requiresClinicalGate: true,
};

const SELF_GROWTH_PROGRAMS = [
  {
    id: "self_compassion_exam_anxiety",
    groupId: "self_growth",
    title: "考试焦虑下的自我关怀书写",
    badge: "备考减压",
    badgeTone: "celadon",
    fitFor: "面向备考紧张、担心考砸后容易陷入自我苛责的自我关怀练习",
    duration: "共 3 节，每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_exam_anxiety",
  },
  {
    id: "academic_pressure_sleep_health",
    groupId: "self_growth",
    title: "学业压力与睡眠健康促进",
    badge: "睡眠节律",
    badgeTone: "celadon",
    fitFor: "面向节奏紧凑、睡前难放松或容易熬夜绷紧的节律调整练习",
    duration: "共 3 节，每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health",
  },
  {
    id: "self_compassion_relationship_growth",
    groupId: "self_growth",
    title: "亲密关系中的自我成长书写",
    badge: "关系成长",
    badgeTone: "warm",
    fitFor: "面向在亲密与重要关系中练习自我观察、沟通与温和边界",
    duration: "共 3 节，每节 10–15 分钟",
    url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_relationship_growth",
  },
  {
    id: "relationship_pilot_campus",
    groupId: "self_growth",
    title: "关系探索试点",
    badge: "五阶探索",
    badgeTone: "warm",
    fitFor: "包含起点测评、互动表达、变化曲线与阶段手记的渐进探索",
    duration: "五阶段渐进探索，每一步均可随时暂停",
    url: "/subpackages/pilot/pages/relationship-pilot/index",
  },
];

const SPECIALTY_GROUPS = [
  {
    id: "parenting",
    title: "养育与家庭专题",
    flagship: FLAGSHIP_SPECIALTY,
    weeks: FLAGSHIP_WEEKS,
    items: [FLAGSHIP_SPECIALTY],
  },
  {
    id: "self_growth",
    title: "自我关怀与成长专题",
    items: SELF_GROWTH_PROGRAMS,
  },
];

const HIGH_RISK_LEVELS = new Set(["high", "crisis", "elevated_crisis"]);

const PP_TRIAGE_CLUSTERS = new Set(["CL-01", "CL-05", "CL-07"]);

const PP_ASSESSMENT_IDS = new Set([
  "parental_burnout_pba",
  "self_compassion_scs_cn",
  "parent_reflective_functioning_prfq",
  "rfq8_reflective_functioning",
]);

const SLEEP_ASSESSMENT_IDS = new Set(["sleep_isi_psqi"]);

const EXAM_ASSESSMENT_IDS = new Set([
  "academic_buoyancy_4",
  "study_engagement_uwes_s_17",
]);

const RELATIONSHIP_ASSESSMENT_IDS = new Set([
  "regulatory_focus_relationship_18",
  "micro_ysq_relationship_18",
  "relationship_initiation_intention_action",
]);

const CLUSTER_LABEL_MAP = (Array.isArray(triageBundle.scene_clusters) ? triageBundle.scene_clusters : []).reduce(
  (acc, item) => {
    if (item && item.cluster_id && item.button_label) {
      acc[String(item.cluster_id).toUpperCase()] = String(item.button_label);
    }
    return acc;
  },
  {},
);

function isHighRiskLevel(riskLevel) {
  return HIGH_RISK_LEVELS.has(String(riskLevel || "").trim().toLowerCase());
}

function isReadableChineseLabel(value) {
  const text = String(value || "").trim();
  return Boolean(text) && /[\u4e00-\u9fff]/.test(text);
}

function resolveHomeSpecialtyCard(envVersionOverride) {
  const clinical = canShowPendingClinicalContent(envVersionOverride);
  if (clinical && clinical.allowed) {
    return {
      id: FLAGSHIP_SPECIALTY.id,
      kicker: "养育与家庭旗舰专题",
      title: "《松动完美》4 周自助陪伴",
      subtitle: "保留用心，慢慢松开紧绷",
      stampText: FLAGSHIP_SPECIALTY.stampText,
      stampTone: "celadon",
      ctaLabel: "进入专题",
      url: FLAGSHIP_SPECIALTY.topicUrl,
      isFallbackHall: false,
      allHallUrl: PROGRAM_LIST_URL,
    };
  }
  return {
    id: "specialty_hall",
    kicker: "全员可见专题陪伴",
    title: "专项陪伴大厅",
    subtitle: "按主题选适合眼下的阶段陪伴",
    stampText: "专项大厅",
    stampTone: "celadon",
    ctaLabel: "进入大厅",
    url: PROGRAM_LIST_URL,
    isFallbackHall: true,
    allHallUrl: PROGRAM_LIST_URL,
  };
}

function resolveSpecialtyBridge(input) {
  if (!input || typeof input !== "object") return null;
  const {
    clusterId = "",
    scene = "",
    worksheetId = "",
    dimension = "",
    riskLevel = "",
    envVersion,
  } = input;

  if (isHighRiskLevel(riskLevel)) {
    return null;
  }

  const clinicalAllowed = Boolean(canShowPendingClinicalContent(envVersion).allowed);
  const normWorksheetId = String(worksheetId || "").trim().toLowerCase();
  const normClusterId = String(clusterId || "").trim().toUpperCase();
  const normScene = String(scene || "").trim();
  const dimText = isReadableChineseLabel(dimension) ? `（当前关注「${String(dimension).trim()}」）` : "";

  // 1. 测评量表静态规则匹配（精确 worksheetId 优先）
  if (normWorksheetId && PP_ASSESSMENT_IDS.has(normWorksheetId)) {
    if (!clinicalAllowed) return null;
    return {
      ruleId: "bridge_pp_assessment",
      badge: "养育与家庭专题",
      title: FLAGSHIP_SPECIALTY.title,
      reason: `依据本次养育压力或自我关怀测评线索${dimText}，可按四周节奏温和松动自责循环`,
      ctaLabel: "进入《松动完美》专题",
      url: FLAGSHIP_SPECIALTY.topicUrl,
    };
  }

  if (normWorksheetId && SLEEP_ASSESSMENT_IDS.has(normWorksheetId)) {
    return {
      ruleId: "bridge_sleep",
      badge: "睡眠节律",
      title: "学业压力与睡眠健康促进",
      reason: `依据本次睡眠节律测评线索${dimText}，可跟随 3 节睡前减压与节律练习慢慢调整`,
      ctaLabel: "查看睡眠健康专题",
      url: "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health",
    };
  }

  if (normWorksheetId && EXAM_ASSESSMENT_IDS.has(normWorksheetId)) {
    return {
      ruleId: "bridge_exam",
      badge: "备考减压",
      title: "考试焦虑下的自我关怀书写",
      reason: `依据本次学业弹性与学习投入测评线索${dimText}，可用 3 节自我关怀书写缓和备考紧绷`,
      ctaLabel: "查看备考自我关怀专题",
      url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_exam_anxiety",
    };
  }

  if (normWorksheetId && RELATIONSHIP_ASSESSMENT_IDS.has(normWorksheetId)) {
    return {
      ruleId: "bridge_relationship",
      badge: "五阶探索",
      title: "关系探索试点",
      reason: `依据本次关系倾向与互动模式测评线索${dimText}，可进入五阶段关系探索继续观察`,
      ctaLabel: "进入关系探索试点",
      url: "/subpackages/pilot/pages/relationship-pilot/index",
    };
  }

  // 2. 首页画面分诊静态规则匹配（真实 clusterId）
  if (normClusterId && PP_TRIAGE_CLUSTERS.has(normClusterId)) {
    if (!clinicalAllowed) return null;
    const label = CLUSTER_LABEL_MAP[normClusterId] || "当前高紧绷画面";
    return {
      ruleId: "bridge_pp_triage",
      badge: "养育与家庭专题",
      title: FLAGSHIP_SPECIALTY.title,
      reason: `依据你刚选的「${label}」画面，适合结合四周练习慢慢松动高标准紧绷`,
      ctaLabel: "进入《松动完美》专题",
      url: FLAGSHIP_SPECIALTY.topicUrl,
    };
  }

  // 3. 日记与情境场景静态规则匹配
  if (normScene) {
    if (normScene.includes("睡前") || normScene.includes("睡眠")) {
      return {
        ruleId: "bridge_sleep",
        badge: "睡眠节律",
        title: "学业压力与睡眠健康促进",
        reason: "依据这次记录里的睡前拉扯场景，可跟随 3 节睡前减压与节律练习慢慢调整",
        ctaLabel: "查看睡眠健康专题",
        url: "/subpackages/tools/pages/program-detail/index?id=academic_pressure_sleep_health",
      };
    }

    if (normScene.includes("考试") || normScene.includes("备考")) {
      return {
        ruleId: "bridge_exam",
        badge: "备考减压",
        title: "考试焦虑下的自我关怀书写",
        reason: "依据这次记录里的考试压力场景，可用 3 节自我关怀书写缓和备考紧绷",
        ctaLabel: "查看备考自我关怀专题",
        url: "/subpackages/tools/pages/program-detail/index?id=self_compassion_exam_anxiety",
      };
    }

    if (
      normScene.includes("作业") ||
      normScene.includes("自责") ||
      normScene.includes("发火") ||
      normScene.includes("养育完美主义")
    ) {
      if (!clinicalAllowed) return null;
      return {
        ruleId: "bridge_pp_diary",
        badge: "养育与家庭专题",
        title: FLAGSHIP_SPECIALTY.title,
        reason: "依据这次记录里的作业拉扯、发火或自责感受，可借四周微练习慢慢松开苛责声音",
        ctaLabel: "进入《松动完美》专题",
        url: FLAGSHIP_SPECIALTY.topicUrl,
      };
    }
  }

  return null;
}

module.exports = {
  PROGRAM_LIST_URL,
  FLAGSHIP_WEEKS,
  FLAGSHIP_SPECIALTY,
  SELF_GROWTH_PROGRAMS,
  SPECIALTY_GROUPS,
  isHighRiskLevel,
  resolveHomeSpecialtyCard,
  resolveSpecialtyBridge,
};
