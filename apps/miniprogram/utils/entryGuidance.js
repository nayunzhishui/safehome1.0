// Author: Antigravity | Date: 2026-11-29 | Tool created by Antigravity
// 小程序一般性日常工具 vs 特异性专项陪伴统一入口、30 秒分流与 1 分钟使用地图单一数据源。

const USAGE_MAP_VERSION = "2026.11-usage-map-v1";
const USAGE_MAP_STORAGE_KEY = "safehome_usage_map_seen";

const QUICK_ROUTE_STATES = [
  {
    id: "acute_anger",
    title: "刚发完火，心里很急",
    subtitle: "想先把火气和紧绷降下来",
    primaryTitle: "3 秒急救 · 先降温",
    actionType: "quick_card",
    url: "/pages/training-card/index?mode=perfectionism&workshop=cooling",
    fallbackUrl: "/pages/training-card/index?mode=perfectionism&workshop=cooling",
    reason: "情绪还在高点时先不讲道理、不复盘，用 1–3 分钟把身体稳住最省力。",
    duration: "约 1–3 分钟",
    secondary: {
      label: "去情绪温度计记一下",
      url: "/pages/thermometer/index",
    },
  },
  {
    id: "bedtime_blame",
    title: "睡前总自责，觉得自己没做好",
    subtitle: "反复回想今天没耐心的瞬间",
    primaryTitle: "松动完美 · 养育专项",
    actionType: "navigate",
    url: "/pages/hot-topics/index?tab=topic",
    reason: "把“一次小岔子”和“我是不是好家长”拆开看，用 2 分钟自查加一件小练习轻轻松绑。",
    duration: "约 3–5 分钟",
    secondary: {
      label: "直接做饼图或翻卡微练",
      url: "/pages/training-card/index?mode=perfectionism",
    },
  },
  {
    id: "sleep_fatigue",
    title: "长期睡不好，人很疲惫",
    subtitle: "晚上脑子停不下来、白天一直耗电",
    primaryTitle: "睡眠与疲惫支持",
    actionType: "navigate",
    url: "/pages/program-detail/index?id=academic_pressure_sleep_health",
    reason: "先照看作息与持续疲惫感，再配合温和的自我关怀书写，不逼自己硬扛。",
    duration: "约 5–8 分钟",
    secondary: {
      label: "看看自我关怀书写",
      url: "/pages/program-detail/index?id=self_compassion_exam_anxiety",
    },
  },
  {
    id: "comm_stuck",
    title: "伴侣或亲子沟通卡壳",
    subtitle: "一开口就容易顶嘴、互相埋怨",
    primaryTitle: "气话换法与关系梳理",
    actionType: "navigate",
    url: "/pages/hot-topics/index?tab=phrases",
    reason: "先直接挑一句今晚用得上的缓和说法，想慢慢理清关系节奏再进关系专项。",
    duration: "约 3–5 分钟",
    secondary: {
      label: "进入家庭与亲密关系专项",
      url: "/pages/program-detail/index?id=self_compassion_relationship_growth",
    },
  },
];

const SPECIALTY_HALL_ITEMS = [
  {
    id: "perfectionism",
    title: "松动完美",
    kicker: "养育完美主义专项",
    fitFor: "高投入家长 · 总自责没做好、怕出错",
    duration: "每次 3–5 分钟 · 全年龄段适用",
    url: "/pages/hot-topics/index?tab=topic",
  },
  {
    id: "self_compassion",
    title: "自我关怀书写",
    kicker: "情绪安抚专项",
    fitFor: "压力大、习惯苛责自己、想练温柔承接",
    duration: "每次 5–8 分钟 · 分节书写",
    url: "/pages/program-detail/index?id=self_compassion_exam_anxiety",
    programId: "self_compassion_exam_anxiety",
  },
  {
    id: "sleep_health",
    title: "睡眠与疲惫支持",
    kicker: "作息与恢复专项",
    fitFor: "入睡难、夜醒、长期带娃耗电",
    duration: "每次 5–8 分钟 · 节律微调",
    url: "/pages/program-detail/index?id=academic_pressure_sleep_health",
    programId: "academic_pressure_sleep_health",
  },
  {
    id: "relationship",
    title: "家庭与亲密关系",
    kicker: "关系沟通专项",
    fitFor: "亲子或伴侣沟通卡壳、易起摩擦",
    duration: "每次 5–8 分钟 · 配合说法库",
    url: "/pages/program-detail/index?id=self_compassion_relationship_growth",
    programId: "self_compassion_relationship_growth",
  },
];

const TOOLBOX_ENTRIES = [
  {
    id: "all_training_cards",
    title: "全部训练卡库",
    subtitle: "按阶段浏览全部日常情绪训练卡",
    url: "/pages/training/index",
    isTab: true,
  },
  {
    id: "all_assessments",
    title: "全部自评量表",
    subtitle: "了解当前情绪、倦怠与自我关怀状态",
    url: "/pages/assessment/index",
    isTab: false,
  },
  {
    id: "therapeutic_assessment",
    title: "支持性评估整理",
    subtitle: "一步步梳理一个反复困扰你的具体问题",
    url: "/pages/therapeutic-assessment/index",
    isTab: false,
  },
  {
    id: "cards_and_phrases",
    title: "常见疑问与说法速查",
    subtitle: "翻看知识卡、陪伴故事与气话换法",
    url: "/pages/hot-topics/index?tab=cards",
    isTab: false,
  },
  {
    id: "usage_map",
    title: "1 分钟使用地图与三步开始",
    subtitle: "看懂日常应急箱与专项陪伴的区别",
    url: "/pages/getting-started/index",
    isTab: false,
  },
];

const USAGE_MAP_LAYERS = [
  {
    id: "general_toolkit",
    badge: "第一层 · 一般性日常工具",
    title: "此刻稳住 · 日常情绪应急箱",
    metaphor: "像家里的常备小药箱，情绪刚起浪、只有几分钟空档时随时拿出来稳住当下。",
    whenToUse: "刚发完火、胸口发紧、或者想顺手记一件刚发生的小事时。",
    includes: [
      "情绪温度计与 3 秒急救（不用登录也能先降降温）",
      "写日记、测一测与本周复盘（看见情绪波动与小变化）",
      "全部日常训练卡与气话换法速查",
    ],
    duration: "每次 1–3 分钟，随用随走",
    entryLabel: "回到此刻稳住",
    entryUrl: "/pages/home/index",
    isTab: true,
  },
  {
    id: "specialty_hall",
    badge: "第二层 · 特异性专项陪伴",
    title: "专项陪伴大厅 · 慢工细磨老问题",
    metaphor: "像按主题整理好的小书房，针对反复踩坑的养育卡点，用 2–4 周温和松动。",
    whenToUse: "发现某件事反复让你内耗（比如睡前总自责、长期睡不好、一沟通就卡壳）时。",
    includes: [
      "松动完美（高投入家长自我苛责与价值饼图微练）",
      "自我关怀书写、睡眠与疲惫支持、家庭与亲密关系专项",
      "随时可换方向、随时可暂停，按自己节奏来",
    ],
    duration: "每次 3–8 分钟，按自己节奏慢慢走",
    entryLabel: "逛逛专项陪伴大厅",
    entryUrl: "/pages/program-list/index",
    isTab: false,
  },
];

const USAGE_MAP_GUIDE_SCRIPT = [
  "欢迎来到安心陪伴，花不到一分钟，带你认清这里的两层用法。",
  "第一层是日常情绪应急箱，适合刚发完火、心里很急、或者只有两三分钟的时候，随时点一下温度计、做一次三秒急救，或者记一件刚发生的小事。",
  "第二层是专项陪伴大厅，适合那些反复让你耗电的老问题，比如睡前总自责没做好、长期睡不好、或者亲子与伴侣沟通容易卡壳。",
  "大厅里有松动完美、自我关怀书写、睡眠与疲惫支持、家庭与亲密关系四个专项，每次三到八分钟，随时可以切换或暂停，按自己的节奏来。",
  "如果此刻拿不准从哪开始，点一下首页的三十秒帮我选，按你现在的感受选一项，就会直接把你带到最省力的那一步。",
  "提醒一句，这里只用于日常自我理解与温和练习，不做诊断也不替代紧急救助；遇到危机请随时打开底部的紧急求助。",
];

function resolveQuickRoute(stateId) {
  const cleanId = String(stateId || "").trim();
  if (!cleanId) return null;
  const matched = QUICK_ROUTE_STATES.find((item) => item.id === cleanId);
  if (!matched) return null;
  return {
    ...matched,
    secondary: matched.secondary ? { ...matched.secondary } : null,
  };
}

module.exports = {
  USAGE_MAP_VERSION,
  USAGE_MAP_STORAGE_KEY,
  QUICK_ROUTE_STATES,
  SPECIALTY_HALL_ITEMS,
  TOOLBOX_ENTRIES,
  USAGE_MAP_LAYERS,
  USAGE_MAP_GUIDE_SCRIPT,
  resolveQuickRoute,
};
