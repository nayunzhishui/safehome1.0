// Author: Antigravity | Date: 2026-12-12 | Updated: 2026-12-15 | Tool created by Antigravity
// 独立工坊分包扩展领域引擎：完整 10 工坊全集、4 能力筛选、6 到 10 号工坊三阶（入门 / 深化 / 沉淀）触感互动纯函数与安全守卫。

const pf = require("../../../utils/perfectionismFlow");
const ws = require("../../../utils/perfectionismWorkshops");
const coreEngine = require("./workshopSeriesEngine");

const CAPABILITY_FILTERS = [
  { key: "all", label: "全部" },
  { key: "steady", label: "稳住" },
  { key: "thought", label: "念头" },
  { key: "loosen", label: "松动" },
  { key: "repair", label: "修复" },
];

const CORE_CAPABILITY_BY_KEY = {
  referee: "thought",
  pie: "loosen",
  experiment: "loosen",
  up: "steady",
  phrases: "repair",
};

const EXTENSION_WORKSHOPS = [
  { key: "rule", shortLabel: "规则松动", title: "规则松动与三层拆解", duration: 4, capability: "loosen", guideKey: "rule" },
  { key: "bedtime", shortLabel: "合上今天", title: "睡前 90 秒合上今天", duration: 2, capability: "steady", guideKey: "bedtime" },
  { key: "compare", shortLabel: "断比较", title: "刷群 60 秒降温断比较", duration: 3, capability: "thought", guideKey: "compare" },
  { key: "handoff", shortLabel: "放手分工", title: "低风险放手分工小约定", duration: 5, capability: "loosen", guideKey: "handoff" },
  { key: "repair", shortLabel: "温和修复", title: "失控后 3 步去羞耻修复", duration: 4, capability: "repair", guideKey: "repair" },
];

const ALL_WORKSHOPS = [
  ...coreEngine.WORKSHOP_CATALOG.map((item) => ({
    ...item,
    capability: CORE_CAPABILITY_BY_KEY[item.key] || "loosen",
  })),
  ...EXTENSION_WORKSHOPS,
];

const ALL_WORKSHOP_KEY_SET = new Set(ALL_WORKSHOPS.map((item) => item.key));

const WORKSHOP_ALIASES = {
  cooling: "up",
  phrase: "phrases",
  phrases: "phrases",
  swap: "phrases",
  rule: "rule",
  rule_to_guide: "rule",
  error_layers: "rule",
  bedtime: "bedtime",
  sleep_close: "bedtime",
  close_today: "bedtime",
  compare: "compare",
  comparison: "compare",
  comparison_cooldown: "compare",
  handoff: "handoff",
  low_risk_handoff: "handoff",
  repair: "repair",
  conflict_repair: "repair",
  conflict_repair_3step: "repair",
};

function filterWorkshopsByCapability(capabilityKey) {
  const k = String(capabilityKey || "all").trim().toLowerCase();
  if (!k || k === "all") return ALL_WORKSHOPS.slice();
  return ALL_WORKSHOPS.filter((item) => item.capability === k);
}

function resolveFullWorkshopRoute(rawWorkshop) {
  const raw = String(rawWorkshop || "referee").trim().toLowerCase();
  const mapped = WORKSHOP_ALIASES[raw] || (ALL_WORKSHOP_KEY_SET.has(raw) ? raw : "referee");
  return {
    mode: "hub",
    workshop: mapped,
    url: "",
    ruleSubMode: raw === "error_layers" ? "error" : "guide",
  };
}

function getFullWorkshopMeta(key) {
  const resolved = resolveFullWorkshopRoute(key).workshop;
  return ALL_WORKSHOPS.find((item) => item.key === resolved) || ALL_WORKSHOPS[0];
}

const EXTENDED_PP_CARD_CATALOG = {
  ...ws.PP_CARD_CATALOG,
  pp_comparison_cooldown: {
    id: "pp_comparison_cooldown",
    title: "刷班群和育儿帖心慌时60秒降温断比较",
    durationMinutes: 3,
    shortHint: "先扣下手机 60 秒降温，分清硬通知与高光展示，给高焦虑消息减噪",
  },
  pp_low_risk_handoff: {
    id: "pp_low_risk_handoff",
    title: "挑一件低风险小事做放手分工小约定",
    durationMinutes: 5,
    shortHint: "单人私密挑一件不涉安全的低风险小事，只定 1 条底线并容许不同做法",
  },
};

const FULL_WORKSHOP_CARD_IDS = {
  referee: ["pp_inner_referee", "pp_error_three_layers"],
  pie: ["pp_value_basket", "pp_grid_checkin"],
  experiment: ["pp_safe_micro_experiment", "pp_rule_to_guide"],
  up: ["pp_conflict_repair_3step", "pp_six_part_slice"],
  phrases: ["pp_rule_to_guide", "pp_error_three_layers"],
  rule: ["pp_rule_to_guide", "pp_error_three_layers"],
  bedtime: ["pp_inner_referee", "pp_conflict_repair_3step"],
  compare: ["pp_comparison_cooldown", "pp_inner_referee"],
  handoff: ["pp_low_risk_handoff", "pp_safe_micro_experiment"],
  repair: ["pp_conflict_repair_3step", "pp_six_part_slice"],
};

function resolveWorkshopCardIds(workshopKey) {
  const key = resolveFullWorkshopRoute(workshopKey).workshop;
  return (FULL_WORKSHOP_CARD_IDS[key] || FULL_WORKSHOP_CARD_IDS.referee).slice();
}

function hydrateFullPpCard(cardId) {
  const m = EXTENDED_PP_CARD_CATALOG[cardId];
  if (!m) return null;
  return {
    ...m,
    durationText: `约 ${m.durationMinutes} 分钟`,
    url: `/pages/task-detail/index?card_id=${encodeURIComponent(m.id)}&card_title=${encodeURIComponent(m.title)}`,
  };
}

function getFullWorkshopRelatedCards(workshopKey, envVersion) {
  if (!pf.getPerfectionismTopicReleaseState(envVersion).allowed) return [];
  return resolveWorkshopCardIds(workshopKey).map(hydrateFullPpCard).filter(Boolean);
}

function mkExtGuide(explainerId, courseId, title, duration) {
  return {
    explainerId,
    courseId,
    sectionId: explainerId,
    courseUrl: `/subpackages/pilot/pages/course-detail/index?id=${courseId}&section=${explainerId}`,
    title,
    duration,
  };
}

const EXTENSION_WORKSHOP_GUIDES = {
  compare: mkExtGuide("SA-10", "scale_emotion_stress_explainers", "看 66 秒动画说明：停下横向比较与焦虑自责", "约 66 秒"),
  handoff: mkExtGuide("T-04", "guide_miniprogram_walkthrough", "看 95 秒动画示范：只守一条底线的低风险放手", "约 95 秒"),
  repair: mkExtGuide("T-03", "guide_miniprogram_walkthrough", "看 95 秒动画示范：降温后三步温和修复", "约 95 秒"),
};

function getFullWorkshopGuide(key) {
  const meta = getFullWorkshopMeta(key);
  return pf.WORKSHOP_GUIDES[meta.guideKey] || EXTENSION_WORKSHOP_GUIDES[meta.guideKey] || pf.WORKSHOP_GUIDES.referee;
}

function parseOptionalTemp(value) {
  if (value === undefined || value === null || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : null;
}

/* ==================== 工坊 6：规则松动与失误三层拆解 ==================== */

const RULE_FLEXIBILITY_PRESETS = [
  { key: "rigid", pct: 100, label: "100% 刚性必须", shortLabel: "刚性必须", badge: "紧绷死规条", tone: "clay", hint: "非黑即白、不容商量，一累就容易连环自责" },
  { key: "gap", pct: 50, label: "50% 留条门缝", shortLabel: "留条门缝", badge: "留条门缝", tone: "warm", hint: "守住大方向，允许按真实精力缓半步" },
  { key: "guide", pct: 15, label: "15% 弹性指南", shortLabel: "弹性指南", badge: "弹性指南", tone: "celadon", hint: "遇到疲惫自动切入例外条款，不拿日常琐事定罪" },
];

const RULE_WALL_FILTERS = ["全部", "家规松动", "作业", "睡前", "吃饭", "周末"];

const RULE_EXCEPTION_SCENES = ["作业", "睡前", "吃饭", "周末"];

function inferRuleSceneTag(text = "") {
  const s = String(text || "");
  if (/作业|错题|默写|练习|写字|题|考试|预习/.test(s)) return "作业";
  if (/睡前|绘本|玩具|洗漱|关灯|上床|晚睡/.test(s)) return "睡前";
  if (/晚饭|吃饭|摆盘|碗筷|做菜|加菜|营养|厨房/.test(s)) return "吃饭";
  if (/周末|外出|打卡|客厅|外出|放假|周日/.test(s)) return "周末";
  return "日常";
}

function buildRuleTensionState({ tensionPct = 15, rigidRule = "", exceptionClause = "" } = {}) {
  const raw = Number(tensionPct);
  const pct = Number.isFinite(raw) ? Math.max(15, Math.min(100, Math.round(raw))) : 15;
  const rigid = String(rigidRule || "").trim();
  const exc = String(exceptionClause || "").trim();
  const fullFlexible = ws.buildFlexibleGuidePreview({ rigidRule: rigid, exceptionClause: exc });

  let preset = RULE_FLEXIBILITY_PRESETS[2];
  let frameClass = "wh-rule-frame--guide";
  let previewText = fullFlexible;

  if (pct >= 75) {
    preset = RULE_FLEXIBILITY_PRESETS[0];
    frameClass = "wh-rule-frame--rigid";
    previewText = rigid || "先写下或点选一条死规条，再把上方拉杆向左拉松";
  } else if (pct >= 35) {
    preset = RULE_FLEXIBILITY_PRESETS[1];
    frameClass = "wh-rule-frame--gap";
    if (rigid) {
      const softened = rigid
        .replace(/必须|一定得|一定要|一定|绝对不能|绝不能|一点错都不能|不能有一点/g, "尽量")
        .replace(/[。！？!?]+$/, "");
      previewText = exc
        ? `${softened}；精力紧绷时先留条门缝，可按「${exc.replace(/[。！？!?]+$/, "")}」缓半步。`
        : `${softened}；精力见底时先留条门缝，允许按今晚真实状态缓半步。`;
    } else {
      previewText = "写下死规条后，这里会实时松成留有余地的中间指南";
    }
  }

  return {
    pct,
    key: preset.key,
    label: preset.label,
    shortLabel: preset.shortLabel,
    badge: preset.badge,
    tone: preset.tone,
    hint: preset.hint,
    frameClass,
    previewText,
    flexibleGuideText: fullFlexible,
  };
}

function buildRuleExceptionWheelSectors(ruleRewrites = [], activeScene = "作业") {
  const safeScene = RULE_EXCEPTION_SCENES.includes(activeScene) ? activeScene : RULE_EXCEPTION_SCENES[0];
  const saved = (Array.isArray(ruleRewrites) ? ruleRewrites : [])
    .filter((item) => item && typeof item === "object" && item.kind === "exception" && String(item.exception_clause || "").trim());
  const hints = {
    作业: "错题与卡壳留余地",
    睡前: "护住氛围再收尾",
    吃饭: "基础营养不卷摆盘",
    周末: "留出空白不过载",
  };
  return RULE_EXCEPTION_SCENES.map((scene, idx) => {
    const customCount = saved.filter((item) => (RULE_EXCEPTION_SCENES.includes(item.scene) ? item.scene : "作业") === scene).length;
    const presetCount = (RULE_EXCEPTION_PRESETS_BY_SCENE[scene] || []).length;
    return {
      scene,
      num: `0${idx + 1}`,
      active: scene === safeScene,
      customCount,
      totalCount: customCount + presetCount,
      hint: hints[scene] || "日常疲惫例外",
      countLabel: customCount > 0 ? `已存 ${customCount} 条` : `${presetCount} 条参考`,
    };
  });
}

const RULE_EXCEPTION_PRESETS_BY_SCENE = {
  作业: [
    "今晚电量见底或超过九点半，允许留一两道错题明早再改",
    "下班超过八点或头疼时，允许今晚只盯最关键一科的开头",
    "一道题卡壳超过十分钟，允许双方先歇五分钟喝口温水",
  ],
  睡前: [
    "今晚实在太累时，绘本只读孩子翻到的两页就温和收尾",
    "偶尔比计划晚睡二十分钟，先护住睡前气氛不再连环催促",
    "太困时玩具先一起收进大筐，明天有空再按类整理",
  ],
  吃饭: [
    "加班或身体不舒服时，晚饭少做一个菜或点一份稳妥简餐",
    "照常照顾好基本营养即可，省去精致摆盘和多余加菜",
    "今晚饭后碗筷先放水槽泡着，先坐下来喘十五分钟气",
  ],
  周末: [
    "周末至少留出一小时彻底空白，不安排加练也不反复复盘",
    "身体疲惫的周末允许取消一项外出打卡，在家轻松待半天",
    "客厅留一点日常凌乱，周末晚上只收走影响走动的物品",
  ],
};

const ERROR_CHILD_ACCEPTED_PRESETS = [
  "这一次小疏漏不改变孩子依然被认真爱着，我也依然在用心陪伴",
  "事情出了小岔子可以慢慢补，我和孩子之间的安稳连接没有坏掉",
  "今天没按满分走完，但孩子依然是被接纳的，我也不用拿一件事否定自己",
];

function buildFatigueExceptionLibrary(ruleRewrites = [], activeScene = "作业") {
  const scene = RULE_EXCEPTION_SCENES.includes(activeScene) ? activeScene : RULE_EXCEPTION_SCENES[0];
  const saved = (Array.isArray(ruleRewrites) ? ruleRewrites : [])
    .filter((item) => item && typeof item === "object" && item.kind === "exception" && String(item.exception_clause || "").trim())
    .map((item, idx) => ({
      id: String(item.id || `exc-custom-${idx}`),
      scene: RULE_EXCEPTION_SCENES.includes(item.scene) ? item.scene : "作业",
      text: String(item.exception_clause || "").trim(),
      savedAt: String(item.savedAt || item.saved_at || "近期"),
      isCustom: true,
    }));

  const customInScene = saved.filter((item) => item.scene === scene);
  const seen = new Set(customInScene.map((item) => item.text));
  const presetsInScene = (RULE_EXCEPTION_PRESETS_BY_SCENE[scene] || [])
    .filter((text) => !seen.has(text))
    .map((text, idx) => ({
      id: `exc-preset-${scene}-${idx}`,
      scene,
      text,
      savedAt: "预设参考",
      isCustom: false,
    }));

  return {
    scene,
    items: [...customInScene, ...presetsInScene],
    allCustom: saved,
    customCount: saved.length,
  };
}

function buildFlexibleFamilyGuideBook(ruleRewrites = [], activeFilter = "全部") {
  const list = Array.isArray(ruleRewrites) ? ruleRewrites : [];
  const filter = RULE_WALL_FILTERS.includes(activeFilter) ? activeFilter : "全部";
  const guides = [];
  const exceptions = [];
  const seenGuides = new Set();

  list.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    if (item.kind === "exception") {
      const clause = String(item.exception_clause || "").trim();
      if (clause) {
        exceptions.push({
          id: String(item.id || `fb-exc-${idx}`),
          scene: String(item.scene || "日常"),
          text: clause,
          savedAt: String(item.savedAt || item.saved_at || "近期"),
        });
      }
      return;
    }
    if (item.kind !== "error") {
      const flex = String(item.flexible_guide || item.flexibleGuide || "").trim();
      if (flex && !seenGuides.has(flex)) {
        seenGuides.add(flex);
        const rigidRule = String(item.rigid_rule || item.rigidRule || "").trim();
        const exceptionClause = String(item.exception_clause || item.exceptionClause || "").trim();
        guides.push({
          id: String(item.id || `fb-guide-${idx}`),
          rigidRule,
          flexibleGuide: flex,
          exceptionClause,
          sceneTag: inferRuleSceneTag(`${rigidRule} ${flex} ${exceptionClause}`),
          savedAt: String(item.savedAt || item.saved_at || "近期"),
        });
      }
    }
  });

  const filteredGuides = filter === "全部" || filter === "家规松动"
    ? guides
    : guides.filter((g) => g.sceneTag === filter);
  const filteredExceptions = filter === "全部"
    ? exceptions
    : filter === "家规松动"
      ? []
      : exceptions.filter((e) => e.scene === filter);

  const lines = ["【我的弹性家规】"];
  guides.forEach((g, i) => lines.push(`${i + 1}. ${g.flexibleGuide}`));
  if (exceptions.length) {
    lines.push("【疲惫例外条款】");
    exceptions.forEach((e) => lines.push(`- ${e.scene}：${e.text}`));
  }
  lines.push("安全与基本照护红线：儿童人身安全、按时接送、医疗与基本营养照护不适用弹性例外。");

  return {
    guideCount: guides.length,
    exceptionCount: exceptions.length,
    totalStamps: guides.length + exceptions.length,
    activeFilter: filter,
    guides,
    exceptions,
    filteredGuides,
    filteredExceptions,
    filteredCount: filteredGuides.length + filteredExceptions.length,
    copyText: guides.length || exceptions.length ? lines.join("\n") : "",
  };
}

/* ==================== 工坊 7：睡前 90 秒合上今天 ==================== */

const BEDTIME_DRAWER_TIMES = ["明早 8:00", "明早送完娃后", "明天午休 12:30", "明天晚饭前"];

const MORNING_REVIEW_STATUSES = [
  { key: "handled", label: "已顺手处理", shortLabel: "已顺手处理", directionHint: "右滑" },
  { key: "not_serious", label: "白天发现没那么严重", shortLabel: "白天看没那么重", directionHint: "上滑" },
  { key: "deferred", label: "再往后放一步", shortLabel: "再往后缓一步", directionHint: "左滑" },
];

const MORNING_STATUS_LABEL_MAP = MORNING_REVIEW_STATUSES.reduce((acc, item) => {
  acc[item.key] = item.label;
  return acc;
}, {});

function buildMorningDrawerReviewList(bedtimeClosures = []) {
  const items = (Array.isArray(bedtimeClosures) ? bedtimeClosures : [])
    .filter((item) => item && typeof item === "object" && String(item.worry_text || item.worryText || "").trim())
    .map((item, idx) => {
      const status = String(item.morning_status || item.morningStatus || "").trim();
      const safeStatus = MORNING_STATUS_LABEL_MAP[status] ? status : "";
      return {
        id: String(item.id || `bed-rev-${idx}`),
        savedAt: String(item.savedAt || item.saved_at || "近期"),
        worryText: String(item.worry_text || item.worryText || "").trim(),
        steadyThing: String(item.steady_thing || item.steadyThing || "").trim(),
        drawerPut: Boolean(item.drawer_put !== undefined ? item.drawer_put : item.drawerPut),
        drawerTime: String(item.drawer_time || item.drawerTime || "明早 8:00").trim() || "明早 8:00",
        morningStatus: safeStatus,
        morningStatusLabel: MORNING_STATUS_LABEL_MAP[safeStatus] || "待次日轻回看",
      };
    });

  const reviewedCount = items.filter((item) => Boolean(item.morningStatus)).length;
  const notSeriousCount = items.filter((item) => item.morningStatus === "not_serious").length;
  return {
    totalCount: items.length,
    reviewedCount,
    notSeriousCount,
    items,
  };
}

function buildSteadyThingsWall(bedtimeClosures = []) {
  const seen = new Set();
  const items = [];
  (Array.isArray(bedtimeClosures) ? bedtimeClosures : []).forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const text = String(item.steady_thing || item.steadyThing || "").trim();
    if (!text) return;
    const key = `${item.id || idx}:${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    const status = String(item.morning_status || item.morningStatus || "").trim();
    const safeStatus = MORNING_STATUS_LABEL_MAP[status] ? status : "";
    items.push({
      id: String(item.id || `steady-${idx}`),
      savedAt: String(item.savedAt || item.saved_at || "近期"),
      text,
      closingLine: String(item.closing_line || item.closingLine || "").trim(),
      drawerTime: String(item.drawer_time || item.drawerTime || "").trim(),
      worryText: String(item.worry_text || item.worryText || "").trim(),
      morningStatus: safeStatus,
      morningStatusLabel: safeStatus ? MORNING_STATUS_LABEL_MAP[safeStatus] : "",
    });
  });
  return items;
}

/* ==================== 工坊 8：刷群 60 秒降温断比较 ==================== */

const COMPARE_TRIGGER_SOURCES = ["班级群晒成绩", "家长群比进度", "育儿帖焦虑", "亲友对比"];

const COMPARE_NOISE_CHIPS = ["别人家进度", "满屏满分截图", "超前加练帖", "升学焦虑词"];

const COMPARE_REALITY_CHECK_PRESETS = [
  "群里和帖子里展示的是剪裁过的高光瞬间，不是别人家的完整日常",
  "每个孩子的节奏和底座不同，一页聊天记录定不了我家孩子的未来",
  "我刷完心里发慌，是因为我很在意孩子，但这会儿继续刷只会更耗电",
];

const COMPARE_REALITY_FLIP_CARDS = [
  {
    id: "slice-highlight",
    frontTag: "屏幕剪裁高光",
    frontText: "群里接龙全是满分和超前进度，看起来像只有我家慢半拍",
    backTag: "翻面看现实切片",
    backText: COMPARE_REALITY_CHECK_PRESETS[0],
  },
  {
    id: "slice-rhythm",
    frontTag: "横向模板焦虑",
    frontText: "刷到一条升学焦虑热帖，忍不住拿别人家的进度条衡量自家娃",
    backTag: "翻面看现实切片",
    backText: COMPARE_REALITY_CHECK_PRESETS[1],
  },
  {
    id: "slice-battery",
    frontTag: "越刷越耗电",
    frontText: "越慌越想继续往下翻，以为多看几条评论就能找到安心感",
    backTag: "翻面看现实切片",
    backText: COMPARE_REALITY_CHECK_PRESETS[2],
  },
];

const COMPARE_FILTER_PRESETS = [
  { label: "0% 全部放行", level: 0 },
  { label: "60% 轻滤杂音", level: 60 },
  { label: "100% 只留硬通知", level: 100 },
];

const COMPARE_FILTER_PREVIEW_MESSAGES = [
  {
    id: "cmp-msg-hw",
    isHardNotice: true,
    tag: "老师硬通知",
    sender: "班主任置顶",
    text: "明早 8:00 交语文练习册，周四下午全班视力复查请穿校服。",
  },
  {
    id: "cmp-msg-brag",
    isHardNotice: false,
    tag: "高光晒娃",
    sender: "群聊闲聊",
    text: "我家昨晚又多刷了两套奥数卷，刚背完一百个英语单词。",
  },
  {
    id: "cmp-msg-pickup",
    isHardNotice: true,
    tag: "学校硬通知",
    sender: "家校接送提醒",
    text: "周五放学时间调整为 16:40，东门接送区照常开放。",
  },
  {
    id: "cmp-msg-rank",
    isHardNotice: false,
    tag: "焦虑热帖",
    sender: "推荐信息流",
    text: "小学三年级再不提前抢跑，后面就再也追不上了。",
  },
];

function buildCompareFilterPreview(rawLevel = 75) {
  const n = Number(rawLevel);
  const level = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 75;
  const noiseOpacity = Number(Math.max(0.14, 1 - (level / 100) * 0.86).toFixed(2));
  let statusText = "滤网未开启：高光晒娃与焦虑帖正在抢占视线";
  if (level >= 80) statusText = `已过滤 ${level}% 比较杂音：学校硬通知依然清晰，晒娃与焦虑帖已退为淡墨背景`;
  else if (level >= 40) statusText = `已过滤 ${level}% 比较杂音：保留老师硬通知，高焦虑闲聊正在退潮`;

  const messages = COMPARE_FILTER_PREVIEW_MESSAGES.map((msg) => ({
    ...msg,
    muted: !msg.isHardNotice && level >= 50,
    opacityVal: msg.isHardNotice ? "1" : String(noiseOpacity),
  }));
  return {
    level,
    noiseOpacity,
    statusText,
    messages,
  };
}

const COMPARE_NOISE_LAYERS = [
  {
    tone: "celadon",
    tag: "保留",
    title: "学校硬通知（作业 / 接送 / 体检 / 缴费）",
    detail: "只保留老师置顶公告与学校正式通知，绝不建议盲目退班群，避免漏掉必要事项。",
  },
  {
    tone: "warm",
    tag: "降噪",
    title: "晒娃闲聊、加练攀比与焦虑育儿帖",
    detail: "把非通知类闲聊群折叠静音，或设定固定时段再扫一眼，睡前不刷对比热帖。",
  },
];

const COMPARE_NEXT_STEP_PRESETS = [
  "把手机反扣到客厅桌角，去喝半杯温水，只看自家今晚这一件小事",
  "确认完老师硬通知就退出聊天窗口，陪孩子安静读十分钟或早点洗漱",
  "今晚先不加任何额外练习，按原本的七分节奏平稳收尾",
];

const COMPARE_BOUNDARY_PRESETS = [
  "班群只保留老师正式通知提醒，家长闲聊时段设为免打扰",
  "每天只在午休和晚饭后各看一次家长群，其余时间把群聊折叠",
  "睡前一小时不刷育儿对比帖和升学焦虑视频",
  "把学校硬通知单独记到备忘，不反复上下翻聊天记录看别人进度",
];

function buildCompareBoundaryAnchor({ selectedRules = [], customRule = "" } = {}) {
  const list = [
    ...(Array.isArray(selectedRules) ? selectedRules : []),
    String(customRule || "").trim(),
  ].map((s) => String(s || "").trim()).filter(Boolean);
  if (!list.length) return null;
  return {
    trigger: "刷班群或育儿帖刚觉得心慌想对比时",
    action: list[0],
    plan_b: list[1] || "先扣下手机做 60 秒慢呼气，只核对老师正式通知不翻闲聊",
    cadence: "每日看群边界",
    review_status: "",
    source: "compare_l2_boundary",
  };
}

function normalizeComparisonNote(raw = {}, idx = 0) {
  const beforeTemp = parseOptionalTemp(raw.before_temp !== undefined ? raw.before_temp : raw.beforeTemp);
  const afterTemp = parseOptionalTemp(raw.after_temp !== undefined ? raw.after_temp : raw.afterTemp);
  const safeBefore = beforeTemp === null ? 6 : beforeTemp;
  const drop = afterTemp !== null ? safeBefore - afterTemp : null;
  return {
    id: String(raw.id || `cmp-${idx}`),
    savedAt: String(raw.savedAt || raw.saved_at || "近期"),
    triggerSource: String(raw.trigger_source || raw.triggerSource || "消息比较心慌").trim(),
    beforeTemp: safeBefore,
    beforePct: Math.max(8, safeBefore * 10),
    afterTemp,
    afterPct: afterTemp === null ? 0 : Math.max(6, afterTemp * 10),
    hasAfterTemp: afterTemp !== null,
    drop,
    dropLabel: afterTemp === null
      ? `降温前 ${safeBefore} 分 / 待补记降温后`
      : drop > 0
        ? `${safeBefore} 分 -> ${afterTemp} 分（降了 ${drop} 分）`
        : drop === 0
          ? `${safeBefore} 分 -> ${afterTemp} 分（持平）`
          : `${safeBefore} 分 -> ${afterTemp} 分（先歇一会）`,
    realityNote: String(raw.reality_note || raw.realityNote || "").trim(),
    nextStep: String(raw.next_step || raw.nextStep || raw.note || "").trim(),
    noiseRules: Array.isArray(raw.noise_rules || raw.noiseRules) ? (raw.noise_rules || raw.noiseRules) : [],
  };
}

function summarizeComparisonDrop(preventionNotes = []) {
  const items = (Array.isArray(preventionNotes) ? preventionNotes : [])
    .filter((item) => item && typeof item === "object" && item.kind === "comparison")
    .map(normalizeComparisonNote);

  const completed = items.filter((item) => item.hasAfterTemp);
  const pending = items.filter((item) => !item.hasAfterTemp);
  const round1 = (sum, cnt) => (cnt > 0 ? Number((sum / cnt).toFixed(1)) : null);

  const avgBefore = round1(completed.reduce((acc, i) => acc + i.beforeTemp, 0), completed.length);
  const avgAfter = round1(completed.reduce((acc, i) => acc + i.afterTemp, 0), completed.length);
  const avgDrop = round1(completed.reduce((acc, i) => acc + (i.beforeTemp - i.afterTemp), 0), completed.length);

  let summaryText = "先在「入门」记下一次 60 秒降温断比较，再在下方补记降温后心慌分值，这里会自动算出平均心慌落差。";
  if (completed.length > 0) {
    summaryText = `已记录 ${completed.length} 次降温前后对照：平均心慌从 ${avgBefore} 分回落到 ${avgAfter} 分（平均下降 ${avgDrop} 分）。`;
  } else if (pending.length > 0) {
    summaryText = `已有 ${pending.length} 条断比较记录等待补记降温后分值，轻点下方分值按钮即可记录（含 0 分完全平复）。`;
  }

  return {
    totalCount: items.length,
    completedCount: completed.length,
    pendingCount: pending.length,
    avgBefore,
    avgBeforePct: avgBefore !== null ? Math.max(8, Math.min(100, Math.round(avgBefore * 10))) : 0,
    avgAfter,
    avgAfterPct: avgAfter !== null ? Math.max(6, Math.min(100, Math.round(avgAfter * 10))) : 0,
    avgDrop,
    summaryText,
    items,
  };
}

/* ==================== 工坊 9：低风险放手分工小约定 ==================== */

const HANDOFF_EMERGENCY_URL = "/pages/emergency-guide/index?subtype=H3_child_harm_or_dv";
const HANDOFF_SOLO_FALLBACK_LABEL = "暂无人可交接：今晚把非必需家务延到明天";
const HANDOFF_REST_MINUTES = [15, 20, 25, 30];

function buildHandoffHourglassState(rawMinutes = 20) {
  const n = Number(rawMinutes);
  const minutes = HANDOFF_REST_MINUTES.includes(n) ? n : 20;
  const idx = HANDOFF_REST_MINUTES.indexOf(minutes);
  const bottomSandPct = 36 + idx * 18;
  const topSandPct = Math.max(18, 86 - idx * 18);
  return {
    minutes,
    topSandPct,
    bottomSandPct,
    label: `${minutes} 分钟喘息沙漏`,
    hint: `交接出去或延后琐事后，稳稳给自己留足 ${minutes} 分钟不被打断的喘息`,
  };
}

function extractHandoffRestMinutes(raw = {}) {
  const explicit = Number(raw.rest_minutes !== undefined ? raw.rest_minutes : raw.restMinutes);
  if (Number.isFinite(explicit) && explicit >= 5 && explicit <= 120) return Math.round(explicit);
  const text = String(raw.rest_plan || raw.restPlan || "").trim();
  if (!text) return 0;
  const numMatch = text.match(/(\d{1,2})\s*分钟/);
  if (numMatch) return Math.max(5, Math.min(60, Number(numMatch[1])));
  if (text.includes("三十")) return 30;
  if (text.includes("二十五")) return 25;
  if (text.includes("二十")) return 20;
  if (text.includes("十五")) return 15;
  return 15;
}

const HANDOFF_CANDIDATES_BY_STAGE = {
  all: [
    "今晚饭后洗碗与收拾餐桌整包交出",
    "今晚陪孩子洗漱吹头发交由家人负责",
    "周末带孩子下楼散步半小时整包交出",
  ],
  preschool: [
    "今晚陪读两页睡前绘本交由伴侣或家人按他自己的讲法完成",
    "今晚睡前收玩具进大筐交由家人带着孩子一起完成",
    "下午带孩子在小区安全空地玩二十分钟整包交出",
  ],
  primary: [
    "今晚孩子洗漱和提醒整理书包交由家人负责",
    "今晚陪孩子跳绳或下楼散步十五分钟整包交出",
    "今晚饭后收拾餐桌和切水果整包交出",
  ],
  teen: [
    "今晚饭后收拾厨房和准备明早基础食材整包交出",
    "周末跑腿采购日常文具与生活用品整包交出",
    "今晚提醒关客厅大灯和给手机充电整包交出",
  ],
};

const HANDOFF_SOLO_DEFER_OPTIONS = [
  "今晚客厅玩具和杂物只留出通道，归类整理安心延到明天",
  "非明早急穿的衣物今晚先不叠，明天有空再慢慢收",
  "今晚晚饭精简一个菜或选稳妥简餐，给自己省出二十分钟",
];

const HANDOFF_BOTTOM_LINE_PRESETS = [
  "九点半前洗漱完毕上床，其余顺序完全由对方决定",
  "把餐桌和台面擦净收稳即可，不用按我的摆放习惯来",
  "在安全范围内玩满二十分钟准时回家，过程我不中途过问",
];

const HANDOFF_ALLOW_DIFF_PRESETS = [
  "容许对方按自己的节奏和话术来做，我不站在旁边指点也不悄悄返工",
  "只要守住那一条底线，哪怕流程和我平时不一样也算顺利完成",
  "交出去后我就离开现场去另一间屋歇着，把控制权真正交给对方",
];

const HANDOFF_REST_PRESETS = [
  "关上门独处 20 分钟喝杯热茶，不看手机也不听门外动静",
  "戴上耳机听两首喜欢的歌或泡个脚歇满 15 分钟",
  "下楼慢走 20 分钟吹吹风，只照顾自己的呼吸和肩膀",
];

const HANDOFF_REVIEW_STATUSES = [
  { key: "held_line", label: "守住底线没返工", shortLabel: "守住底线没返工" },
  { key: "rested_ten_min", label: "中途想接手但多歇了十分钟", shortLabel: "多歇了十分钟" },
  { key: "switched_solo", label: "暂不适合交接改做自我降级", shortLabel: "改做自我降级" },
];

const HANDOFF_REVIEW_LABEL_MAP = HANDOFF_REVIEW_STATUSES.reduce((acc, item) => {
  acc[item.key] = item.label;
  return acc;
}, {});

function getHandoffCandidatesForStage(stageId) {
  const k = String(stageId || "all").trim().toLowerCase();
  return (HANDOFF_CANDIDATES_BY_STAGE[k] || HANDOFF_CANDIDATES_BY_STAGE.all).slice();
}

function canProceedHandoff(safetyConfirmed) {
  return safetyConfirmed === true;
}

function buildHandoffNonBlamePhrase({
  taskTitle = "",
  bottomLine = "",
  allowDiff = "",
  restPlan = "",
  soloFallback = false,
} = {}) {
  const task = String(taskTitle || "").trim();
  const line = String(bottomLine || "").trim().replace(/[。！？!?]+$/, "");
  const rest = String(restPlan || "").trim().replace(/[。！？!?]+$/, "");
  if (soloFallback) {
    return `今晚家里暂无人交接，我允许自己把「${task || "非必需家务"}」安心延到明天；先留出这段时间${rest || "歇二十分钟"}，照顾好自己的电量。`;
  }
  if (!task) return "";
  const parts = [`今晚「${task}」这一块拜托你全权负责`];
  if (line) parts.push(`只要守住「${line}」这条底线就行`);
  parts.push(allowDiff ? "具体顺序和做法我都听你的，不中途返工" : "按你顺手的方式来就好");
  if (rest) parts.push(`我先去${rest}，辛苦你啦`);
  return `${parts.join("，")}。`;
}

function buildHandoffBookSummary(preventionNotes = []) {
  const items = (Array.isArray(preventionNotes) ? preventionNotes : [])
    .filter((item) => item && typeof item === "object" && item.kind === "handoff")
    .map((item, idx) => {
      const status = String(item.review_status || item.reviewStatus || "").trim();
      const safeStatus = HANDOFF_REVIEW_LABEL_MAP[status] ? status : "";
      const restMinutes = extractHandoffRestMinutes(item);
      return {
        id: String(item.id || `ho-${idx}`),
        savedAt: String(item.savedAt || item.saved_at || "近期"),
        taskTitle: String(item.task_title || item.taskTitle || "低风险分工小约定").trim(),
        bottomLine: String(item.bottom_line || item.bottomLine || "").trim(),
        allowDiff: String(item.allow_diff || item.allowDiff || "").trim(),
        handoffPhrase: String(item.handoff_phrase || item.handoffPhrase || "").trim(),
        restPlan: String(item.rest_plan || item.restPlan || "").trim(),
        restMinutes,
        soloFallback: Boolean(item.solo_fallback !== undefined ? item.solo_fallback : item.soloFallback),
        reviewStatus: safeStatus,
        reviewLabel: HANDOFF_REVIEW_LABEL_MAP[safeStatus] || "待事后轻复盘",
      };
    });

  const verifiedItems = items.filter((item) => item.reviewStatus === "held_line" || item.reviewStatus === "rested_ten_min" || item.soloFallback);
  const restRecords = items.filter((item) => Boolean(item.restPlan));
  const totalRestMinutes = items.reduce((acc, item) => acc + (Number(item.restMinutes) || 0), 0);
  return {
    totalCount: items.length,
    verifiedCount: verifiedItems.length,
    restCount: restRecords.length,
    totalRestMinutes,
    items,
    verifiedItems,
  };
}

/* ==================== 工坊 10：失控后 3 步去羞耻修复 ==================== */

const REPAIR_SIX_STEP_PREVIEW = [
  "1 事件",
  "2 想法",
  "3 身心",
  "4 行为",
  "5 短长期结果",
  "6 下次缺口",
];

function checkRepairAntiBackfire(text = "") {
  const s = String(text || "").trim();
  if (!s) return { triggered: false, hint: "" };
  const hasBlameTurn = /(?:但是|可是|不过|其实).{0,6}(?:因为你|怪你|你先|你不)|还不是因为你|谁让你先|都怪你/.test(s);
  const hasComfortDemand = /(?:别生|不要生)(?:妈妈|爸爸|我)(?:的)?气|快抱抱(?:妈妈|爸爸|我)|原谅(?:妈妈|爸爸|我)好不好|你安慰一下/.test(s);
  if (hasBlameTurn && hasComfortDemand) {
    return {
      triggered: true,
      hint: "提示：这句话里带出了「但是因为你」和「让孩子反过来安慰家长」的表达，删掉这两处会让修复更安稳纯粹。",
    };
  }
  if (hasBlameTurn) {
    return {
      triggered: true,
      hint: "防反噬提示：检测到类似「但是因为你 / 还不是因为你」的转折，这次只认自己的急躁，不借道歉翻旧账。",
    };
  }
  if (hasComfortDemand) {
    return {
      triggered: true,
      hint: "边界提示：检测到可能让孩子反过来安慰大人的说法，允许孩子慢慢缓一缓，不用急着让他安抚我们。",
    };
  }
  return { triggered: false, hint: "" };
}

const REPAIR_BOUNDARY_REMINDERS = [
  "不求孩子反过来安慰家长（不为自己的内疚向孩子索要安抚）",
  "不借道歉翻旧账（认下语气太冲后，不紧接着补一句“还不是因为你先磨蹭”）",
];

const REPAIR_TEMP_PRESETS = [
  { label: "3 分 平稳", value: 3 },
  { label: "5 分 有点紧", value: 5 },
  { label: "7 分 还能稳住", value: 7 },
  { label: "8 分 先降温", value: 8 },
];

const REPAIR_TEMPLATES_BY_STAGE = {
  all: {
    step1Ack: "刚才我语气太冲、声音太大了，是我自己那会儿太急了。",
    step2Separate: "这不是你不好，你本身依然是被认真爱着的，只是刚才那件事卡住了。",
    step3Next: "下次我觉得自己要急起来时，先去喝口水停三分钟，平静下来我们再一起商量。",
  },
  preschool: {
    step1Ack: "刚才妈妈声音太大把你吓到了，是妈妈刚才太着急没稳住。",
    step2Separate: "不是你不乖，妈妈一直都爱你，刚才只是我们俩都累了。",
    step3Next: "下次妈妈觉得快发火时先抱抱自己吹三口气，咱们慢一点再来。",
  },
  primary: {
    step1Ack: "刚才盯作业我越催越急、话说重了，是我自己把时间压力扛得太紧了。",
    step2Separate: "这道题卡壳不代表你笨，也不是你故意气我，我们先把情绪和题目分开。",
    step3Next: "下次写题卡住超过十分钟，我先离开书桌歇五分钟，等你缓过来咱们只看这一问。",
  },
  teen: {
    step1Ack: "刚才我太焦虑成绩话赶话说重了，语气确实冲，这一点我认。",
    step2Separate: "我不是否定你这个人，也不是要把所有压力推给你，只是我自己没管好担心。",
    step3Next: "这会儿不用马上给我回应，下次我感觉要急躁时先停住，等你方便我们再平心静气聊。",
  },
};

const REPAIR_WARMTH_TAGS = [
  "气氛缓和了",
  "没继续反复自责",
  "孩子愿意继续说话了",
  "我自己肩颈松下来一点",
];

function getRepairTemplateForStage(stageId) {
  const k = String(stageId || "all").trim().toLowerCase();
  const tpl = REPAIR_TEMPLATES_BY_STAGE[k] || REPAIR_TEMPLATES_BY_STAGE.all;
  return { ...tpl };
}

function evaluateRepairCoolingGuard(repairTemp) {
  const parsed = parseOptionalTemp(repairTemp);
  if (parsed === null) {
    return {
      blocked: true,
      reason: "unset",
      canWrite: false,
      needsGrounding: false,
      temp: null,
      message: "请先点选此刻紧绷温度（0 到 10 分），确认已降到 7 分及以下再开始写修复话术。",
    };
  }
  if (parsed >= 8) {
    return {
      blocked: true,
      reason: "overheated",
      canWrite: false,
      needsGrounding: true,
      temp: parsed,
      message: `此刻紧绷温度已到 ${parsed} 分（8 分及以上只降温不硬写修复），请先完成 1 分钟着陆暂停，缓到 7 分及以下再回来。`,
    };
  }
  return {
    blocked: false,
    reason: "ready",
    canWrite: true,
    needsGrounding: false,
    temp: parsed,
    message: "",
  };
}

function buildRepairThreeStepPhrase({ step1Ack = "", step2Separate = "", step3Next = "" } = {}) {
  return [step1Ack, step2Separate, step3Next]
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .join(" ");
}

function buildRepairHistoryView(repairRecords = []) {
  return (Array.isArray(repairRecords) ? repairRecords : [])
    .filter((item) => item && typeof item === "object" && String(item.full_phrase || item.step1_ack || item.kind_reply || "").trim())
    .map((item, idx) => {
      const tags = Array.isArray(item.warmth_tags || item.warmthTags)
        ? (item.warmth_tags || item.warmthTags).map((t) => String(t || "").trim()).filter(Boolean)
        : [];
      const tagMap = {};
      tags.forEach((t) => { tagMap[t] = true; });
      const temp = parseOptionalTemp(item.temp);
      return {
        id: String(item.id || `rep-v-${idx}`),
        kind: String(item.kind || "conflict_repair"),
        savedAt: String(item.savedAt || item.saved_at || "近期"),
        temp,
        tempLabel: temp === null ? "已降温" : `当时温度 ${temp} 分`,
        step1Ack: String(item.step1_ack || item.step1Ack || "").trim(),
        step2Separate: String(item.step2_separate || item.step2Separate || "").trim(),
        step3Next: String(item.step3_next || item.step3Next || "").trim(),
        fullPhrase: String(item.full_phrase || item.fullPhrase || item.kind_reply || "").trim(),
        warmthTags: tags,
        warmthTagMap: tagMap,
        warmthNote: String(item.warmth_note || item.warmthNote || "").trim(),
      };
    });
}

module.exports = {
  CAPABILITY_FILTERS,
  EXTENSION_WORKSHOPS,
  ALL_WORKSHOPS,
  filterWorkshopsByCapability,
  resolveFullWorkshopRoute,
  getFullWorkshopMeta,
  EXTENDED_PP_CARD_CATALOG,
  FULL_WORKSHOP_CARD_IDS,
  resolveWorkshopCardIds,
  getFullWorkshopRelatedCards,
  EXTENSION_WORKSHOP_GUIDES,
  getFullWorkshopGuide,
  parseOptionalTemp,
  RULE_FLEXIBILITY_PRESETS,
  RULE_WALL_FILTERS,
  RULE_EXCEPTION_SCENES,
  RULE_EXCEPTION_PRESETS_BY_SCENE,
  ERROR_CHILD_ACCEPTED_PRESETS,
  buildRuleTensionState,
  buildRuleExceptionWheelSectors,
  buildFatigueExceptionLibrary,
  buildFlexibleFamilyGuideBook,
  BEDTIME_DRAWER_TIMES,
  MORNING_REVIEW_STATUSES,
  buildMorningDrawerReviewList,
  buildSteadyThingsWall,
  COMPARE_TRIGGER_SOURCES,
  COMPARE_NOISE_CHIPS,
  COMPARE_REALITY_CHECK_PRESETS,
  COMPARE_REALITY_FLIP_CARDS,
  COMPARE_FILTER_PRESETS,
  COMPARE_FILTER_PREVIEW_MESSAGES,
  buildCompareFilterPreview,
  COMPARE_NOISE_LAYERS,
  COMPARE_NEXT_STEP_PRESETS,
  COMPARE_BOUNDARY_PRESETS,
  buildCompareBoundaryAnchor,
  normalizeComparisonNote,
  summarizeComparisonDrop,
  HANDOFF_EMERGENCY_URL,
  HANDOFF_SOLO_FALLBACK_LABEL,
  HANDOFF_REST_MINUTES,
  buildHandoffHourglassState,
  extractHandoffRestMinutes,
  HANDOFF_CANDIDATES_BY_STAGE,
  HANDOFF_SOLO_DEFER_OPTIONS,
  HANDOFF_BOTTOM_LINE_PRESETS,
  HANDOFF_ALLOW_DIFF_PRESETS,
  HANDOFF_REST_PRESETS,
  HANDOFF_REVIEW_STATUSES,
  getHandoffCandidatesForStage,
  canProceedHandoff,
  buildHandoffNonBlamePhrase,
  buildHandoffBookSummary,
  REPAIR_SIX_STEP_PREVIEW,
  REPAIR_BOUNDARY_REMINDERS,
  REPAIR_TEMP_PRESETS,
  REPAIR_TEMPLATES_BY_STAGE,
  REPAIR_WARMTH_TAGS,
  checkRepairAntiBackfire,
  getRepairTemplateForStage,
  evaluateRepairCoolingGuard,
  buildRepairThreeStepPhrase,
  buildRepairHistoryView,
};
