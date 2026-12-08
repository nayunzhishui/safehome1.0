// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
// 伴随式短片导览（拉取 /api/content-map/scale-explainers 并带本地兜底）与写后温柔质检/三段即时回应。

const {
  evaluateOfflineRisk,
  resolveOfflineConfirmation,
  OFFICIAL_HOTLINES_DK09,
  RULE_BUNDLE_HASH,
  SHORT_DISCLAIMER,
} = require("./generatedRiskRules");

const scaleExplainerCache = {};

function stripInternalCodes(text) {
  return String(text || "")
    .replace(/\*\*/g, "")
    .replace(/^(?:SA|G|T)-\d+[：:\s]*/i, "")
    .replace(/\b(?:SA-\d+|G-\d+|T-\d+|K-\d+|PP-\d+|L[0-3])\b[：:\s]*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const EXPLAINER_COURSE_ROUTES = {
  "G-01": {
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "G-01",
    title: "看 90 秒动画导览：心安处怎么用",
    durationLabel: "约 90 秒",
  },
  "T-01": {
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-01",
    title: "看 90 秒动画示范：怎么写清一件小事",
    durationLabel: "约 90 秒",
  },
  "T-02": {
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-02",
    title: "看 100 秒动画示范：支持性整理怎么开写",
    durationLabel: "约 100 秒",
  },
  "T-03": {
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-03",
    title: "看 95 秒动画示范：自我关怀双步书写",
    durationLabel: "约 95 秒",
  },
  "T-04": {
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-04",
    title: "看 95 秒动画示范：价值饼图与微瑕小事",
    durationLabel: "约 95 秒",
  },
  "SA-01": {
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-01",
    title: "看 75 秒动画说明：情绪调节问卷（ERQ）",
    durationLabel: "约 75 秒",
  },
  "SA-02": {
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-02",
    title: "看 78 秒动画说明：接纳与行动问卷（AAQ-II）",
    durationLabel: "约 78 秒",
  },
  "SA-03": {
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-03",
    title: "看 107 秒动画说明：父母养育倦怠问卷（PBA）",
    durationLabel: "约 107 秒",
  },
  "SA-04": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-04",
    title: "看 94 秒动画说明：家长反思功能问卷（PRFQ）",
    durationLabel: "约 94 秒",
  },
  "SA-05": {
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-05",
    title: "看 110 秒动画说明：焦虑与低落自评（GAD-7 / PHQ-9）",
    durationLabel: "约 110 秒",
  },
  "SA-06": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-06",
    title: "看 88 秒动画说明：自我关怀量表（SCS）",
    durationLabel: "约 88 秒",
  },
  "SA-07": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-07",
    title: "看 64 秒动画说明：正念注意觉察量表（MAAS）",
    durationLabel: "约 64 秒",
  },
  "SA-08": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-08",
    title: "看 68 秒动画说明：心理韧性简表（CD-RISC-10）",
    durationLabel: "约 68 秒",
  },
  "SA-09": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-09",
    title: "看 67 秒动画说明：领悟社会支持量表（PSSS）",
    durationLabel: "约 67 秒",
  },
  "SA-10": {
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-10",
    title: "看 66 秒动画说明：完美主义高标准与不一致感",
    durationLabel: "约 66 秒",
  },
  "SA-12": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-12",
    title: "看 59 秒动画说明：反思功能问卷（RFQ-8）",
    durationLabel: "约 59 秒",
  },
  "SA-13": {
    courseId: "scale_traits_life_explainers",
    sectionId: "SA-13",
    title: "看 66 秒动画说明：健康体验自我观察（GHQ-12）",
    durationLabel: "约 66 秒",
  },
  "SA-14": {
    courseId: "scale_traits_life_explainers",
    sectionId: "SA-14",
    title: "看 65 秒动画说明：情绪反应自我观察（EPQ）",
    durationLabel: "约 65 秒",
  },
  "SA-15": {
    courseId: "scale_traits_life_explainers",
    sectionId: "SA-15",
    title: "看 58 秒动画说明：生活满意度量表（SWLS）",
    durationLabel: "约 58 秒",
  },
  "SA-16": {
    courseId: "scale_protective_resources_explainers",
    sectionId: "SA-16",
    title: "看 58 秒动画说明：正念自我观察（FMI）",
    durationLabel: "约 58 秒",
  },
  "SA-17": {
    courseId: "scale_traits_life_explainers",
    sectionId: "SA-17",
    title: "看 63 秒动画说明：健康促进生活方式（HPLP-C）",
    durationLabel: "约 63 秒",
  },
  "SA-18": {
    courseId: "scale_traits_life_explainers",
    sectionId: "SA-18",
    title: "看 63 秒动画说明：一般调节聚焦问卷",
    durationLabel: "约 63 秒",
  },
  "SA-19": {
    courseId: "scale_traits_life_explainers",
    sectionId: "SA-19",
    title: "看 65 秒动画说明：大五特征自我观察",
    durationLabel: "约 65 秒",
  },
  "SA-20": {
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-20",
    title: "看 66 秒动画说明：睡眠困扰与节律科普",
    durationLabel: "约 66 秒",
  },
};

const WORKSHEET_EXPLAINER_MAP = {
  emotion_regulation_erq: "SA-01",
  acceptance_action_aaq2: "SA-02",
  parental_burnout_pba: "SA-03",
  parent_reflective_functioning_prfq: "SA-04",
  gad7_anxiety: "SA-05",
  phq9_cesd10_depression: "SA-05",
  self_compassion_scs_cn: "SA-06",
  mindful_attention_awareness_maas: "SA-07",
  cd_risc10_brief_resilience: "SA-08",
  perceived_social_support_psss: "SA-09",
  rfq8_reflective_functioning: "SA-12",
  ghq12_general_health: "SA-13",
  epq_emotional_stability_24: "SA-14",
  swls_life_satisfaction: "SA-15",
  fmi_12_mindfulness: "SA-16",
  hplp_c_health_promoting_lifestyle: "SA-17",
  regulatory_focus_general_18: "SA-18",
  regulatory_focus_relationship_18: "SA-18",
  big_five_bfi_60: "SA-19",
  big_five_tipi_10: "SA-19",
};

const LEGACY_EXPLAINER_ALIAS_MAP = {
  erq: "SA-01",
  aaq2: "SA-02",
  pba: "SA-03",
  prfq: "SA-04",
  gad7: "SA-05",
  phq9: "SA-05",
  scs: "SA-06",
  maas: "SA-07",
  cdrisc10: "SA-08",
  psss: "SA-09",
  "diary-free": "T-01",
  "diary-six-step": "T-01",
  "ta-hub": "T-02",
  "ta-self-check": "T-02",
  "ta-issue": "T-02",
  "ta-recent-event": "T-02",
  "pp-referee": "SA-10",
  "pp-pie": "T-04",
  "pp-experiment": "T-04",
  "pp-up": "T-03",
  referee: "SA-10",
  pie: "T-04",
  experiment: "T-04",
  up: "T-03",
  cooling: "T-03",
};

function buildCourseEpisodeUrl(courseId, sectionId) {
  const cid = String(courseId || "").trim();
  const sid = String(sectionId || "").trim();
  if (!cid) return "/subpackages/pilot/pages/course/index";
  const base = `/subpackages/pilot/pages/course-detail/index?id=${encodeURIComponent(cid)}`;
  return sid ? `${base}&section=${encodeURIComponent(sid)}` : base;
}

function getExplainerRoute(explainerId) {
  const raw = String(explainerId || "").trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const canonicalId = EXPLAINER_COURSE_ROUTES[upper]
    ? upper
    : (WORKSHEET_EXPLAINER_MAP[raw] || LEGACY_EXPLAINER_ALIAS_MAP[raw.toLowerCase()] || "");
  const entry = canonicalId ? EXPLAINER_COURSE_ROUTES[canonicalId] : null;
  if (!entry) return null;
  return {
    explainerId: entry.sectionId,
    courseId: entry.courseId,
    sectionId: entry.sectionId,
    title: entry.title,
    durationLabel: entry.durationLabel,
    courseUrl: buildCourseEpisodeUrl(entry.courseId, entry.sectionId),
  };
}

function getWorksheetExplainerRoute(worksheetId) {
  const key = String(worksheetId || "").trim();
  if (!key) return null;
  const explainerId = WORKSHEET_EXPLAINER_MAP[key];
  return explainerId ? getExplainerRoute(explainerId) : null;
}

function formatDurationLabel(seconds) {
  const sec = Math.round(Number(seconds) || 0);
  if (sec <= 0) return "约 1 分钟";
  if (sec < 120) return `约 ${sec} 秒`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem ? `约 ${mins} 分 ${rem} 秒` : `约 ${mins} 分钟`;
}

function pickPlayableVideoUrl(item, api) {
  if (!item || typeof item !== "object") return "";
  const resolveUrl = (raw) => {
    const str = String(raw || "").trim();
    if (!str) return "";
    if (/^(https?:\/\/|cloud:\/\/)/i.test(str)) return str;
    if (str.startsWith("/") && api && typeof api.buildMediaUrl === "function") {
      return api.buildMediaUrl(str);
    }
    return "";
  };
  const allowRelativeVideo = item.has_playable_video !== false;
  const candidates = [
    allowRelativeVideo && item.video_urls && item.video_urls.portrait,
    allowRelativeVideo && item.video_urls && item.video_urls.landscape,
    item.video_url,
    item.videoUrl,
    item.videos && item.videos.portrait_9x16 && item.videos.portrait_9x16.url,
    item.videos && item.videos.landscape_16x9 && item.videos.landscape_16x9.url,
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    const resolved = resolveUrl(candidates[i]);
    if (resolved) return resolved;
  }
  return "";
}

function buildScaleGuideObject(rawItem, worksheetId, stage, api) {
  const isResult = stage === "result";
  const route = getWorksheetExplainerRoute(worksheetId)
    || (rawItem && getExplainerRoute(rawItem.id || rawItem.explainer_id))
    || null;

  const fallbackTitle = rawItem && (rawItem.display_title || rawItem.title)
    ? stripInternalCodes(rawItem.display_title || rawItem.title)
    : (isResult ? "60 秒看懂这份结果怎么用" : "60 秒了解这份自评看什么");

  const title = route ? route.title : fallbackTitle;
  const durationLabel = route
    ? route.durationLabel
    : (rawItem && rawItem.duration_sec ? formatDurationLabel(rawItem.duration_sec) : "约 1 分钟");

  const guide = (rawItem && rawItem.pre_test_guide) || {};
  const measures = stripInternalCodes(guide.measures || "帮你把最近一两周的真实感受整理成看得见的线索。");
  const doesNotMeasure = stripInternalCodes(guide.does_not_measure || "这里只用于自我观察与日常陪伴参考，不构成任何医学诊断，也不给家长打分。");
  const howToUse = stripInternalCodes(guide.how_to_use || "看完后挑一个最省力的小练习先试一次，过一两周再对照看看有没有变化。");

  const steps = isResult
    ? [
        `这份结果在看什么：${measures}`,
        `它不代表什么：${doesNotMeasure}`,
        `接下来怎么用：${howToUse}`,
      ]
    : [
        `这份问卷看什么：${measures}`,
        `它不测什么：${doesNotMeasure}`,
        `填完怎么用：${howToUse}`,
      ];

  const writingPrompt = isResult
    ? "先不急着给自己下结论。挑一个最贴近你这周感受的维度，再从下方选一件今晚能做的小事。"
    : "按最近一两周最真实的日常状态选择即可，凭第一感觉作答，填完就能看到温和的阅读说明。";

  return {
    explainerId: (route && route.sectionId) || worksheetId || "scale",
    courseId: route ? route.courseId : "",
    sectionId: route ? route.sectionId : "",
    courseUrl: route ? route.courseUrl : "",
    hasExplainer: Boolean(route),
    videoUrl: pickPlayableVideoUrl(rawItem, api),
    title,
    durationLabel,
    steps,
    writingPrompt,
    vagueExample: "",
    goodExample: "",
    dismissLabel: isResult ? "已了解，继续看结果" : "已了解，开始作答",
  };
}

async function fetchScaleExplainer(api, worksheetId, stage = "pre") {
  const key = String(worksheetId || "").trim();
  if (!key) {
    return buildScaleGuideObject(null, "", stage, api);
  }
  const localRoute = getWorksheetExplainerRoute(key);
  if (localRoute) {
    return buildScaleGuideObject(scaleExplainerCache[key] || null, key, stage, api);
  }
  if (scaleExplainerCache[key] !== undefined) {
    return buildScaleGuideObject(scaleExplainerCache[key], key, stage, api);
  }
  let matched = null;
  if (api && typeof api.getScaleExplainers === "function") {
    try {
      const payload = await api.getScaleExplainers(key);
      const list = payload && Array.isArray(payload.explainers) ? payload.explainers : [];
      matched = list.find((item) => Array.isArray(item.worksheet_ids) && item.worksheet_ids.includes(key)) || list[0] || null;
    } catch (error) {
      matched = null;
    }
  }
  scaleExplainerCache[key] = matched;
  return buildScaleGuideObject(matched, key, stage, api);
}

const loadScaleExplainerGuide = fetchScaleExplainer;

const WORKSHOP_EXPLAINER_ID_MAP = {
  referee: "SA-10",
  pie: "T-04",
  experiment: "T-04",
  up: "T-03",
  cooling: "T-03",
};

async function fetchWorkshopVideoUrl(api, workshopKey) {
  const explainerId = WORKSHOP_EXPLAINER_ID_MAP[workshopKey] || "";
  const route = getExplainerRoute(explainerId);
  return (route && route.courseUrl) || "";
}

const PAGE_COMPANION_GUIDES = {
  getting_started: {
    explainerId: "G-01",
    videoUrl: "",
    steps: [],
    writingPrompt: "",
    vagueExample: "",
    goodExample: "",
    dismissLabel: "已了解",
  },
  diary_free: {
    explainerId: "T-01",
    videoUrl: "",
    steps: [
      "先定住一个画面：几点、在哪、当时在做什么（不用写一整天）。",
      "写下你脱口而出的一句话，或者脑子里一闪而过的念头。",
      "勾出此刻最明显的情绪和强弱，提交后会马上收到三段回应。",
    ],
    writingPrompt: "不用写得像作文，把刚才最卡住的那十秒钟像放慢镜头一样记下来，后面的回应就会更贴近你的处境。",
    vagueExample: "今天真的很烦，又控制不住自己，好崩溃。",
    goodExample: "晚饭后八点多陪写算术题，本子摊开半天只写了三行，我忍不住拔高声音，心里冒出“今晚又要熬到这么晚”。",
    dismissLabel: "已了解，开始写",
  },
  diary_six_step: {
    explainerId: "T-01",
    videoUrl: "",
    steps: [
      "先拉上面的情绪温度；如果已经到 8 分，可以先稳一稳呼吸再回来写。",
      "把“发生了什么”和“脑子里冒出的那句话”分开写，不用急着评判对错。",
      "点出身体的紧绷位置和当时的做法，最后两项可留白，提交即可看到回应。",
    ],
    writingPrompt: "把一团乱麻拆成“事、念头、身体、做法”四小格，本身就能帮大脑先降一点温。",
    vagueExample: "作业写太慢，我很着急，后来吵架了。",
    goodExample: "九点语文作业还差两行，脑子里冒出“今晚又要睡太晚”，胸口发闷，连催了三遍。",
    dismissLabel: "已了解，开始拆开写",
  },
  ta_hub: {
    explainerId: "T-02",
    videoUrl: "",
    steps: [
      "先写下一个你最近反复卡住的问题，不用急着分清谁对谁错。",
      "补充一次具体的小片段和曾经没那么难受的例外时刻，线索就会清楚很多。",
      "所有内容默认只有你自己可见，每一步都可以暂停、修改或随时撤回。",
    ],
    writingPrompt: "不需要把前因后果全想明白才开始；先把最绕不开的那一个疑问放进纸面，我们就从这里慢慢理。",
    vagueExample: "我跟孩子关系不好，不知道怎么办。",
    goodExample: "每次一到写作业或催出门，我明知道喊没用还是忍不住发火，我想弄清自己到底在怕什么。",
    dismissLabel: "已了解，开始整理",
  },
  ta_issue_self_check: {
    explainerId: "T-02",
    videoUrl: "",
    steps: [
      "不用逐条分析，凭第一反应勾出最近一周最耗你精力的 1 到 2 个时刻。",
      "没有哪一项代表你做得不好，它们只是帮你挑出今晚最省力的起步练习。",
      "如果都不贴近，也可以直接点底部“先跳过”，先去记一件刚发生的小事。",
    ],
    writingPrompt: "先圈出 1 到 2 个让你心里微微一紧的日常瞬间，我们从最轻的那一个开始松动。",
    vagueExample: "",
    goodExample: "",
    dismissLabel: "已了解，开始勾画",
  },
  ta_issue: {
    explainerId: "T-02",
    videoUrl: "",
    steps: [
      "用“我想弄清楚……”开头，聚焦一件近期反复出现的互动或感受。",
      "可以顺手补一句“我现在的猜测……”，哪怕还不确定也没关系。",
      "写完后点下方按钮，会先给你一段三段式即时回应，再由你决定是否继续。",
    ],
    writingPrompt: "好的问题不是“我为什么这么差”，而是“在什么时刻，什么让我一下子绷紧了”。写一两句就够。",
    vagueExample: "我情绪不稳定，老是焦虑。",
    goodExample: "我想弄清楚：为什么孩子一拖延我就特别慌？我现在的猜测是怕他以后掉队，也怕家人觉得我没带好。",
    dismissLabel: "已了解，开始写",
  },
  ta_recent_event: {
    explainerId: "T-02",
    videoUrl: "",
    steps: [
      "只挑最近一次具体片段：什么时候、在哪里、和谁一起。",
      "按顺序补一句：身体哪儿紧、脑子里闪过什么念头、你做了什么、之后怎样。",
      "不用解释深层原因，把经过照实写下来，就能看见最真实的线索。",
    ],
    writingPrompt: "像拍一段 30 秒生活片段：写清“当时发生了什么 + 身体和念头 + 接下来怎么了”，两三句话就很好。",
    vagueExample: "昨天又吵架了，心情很差，很无力。",
    goodExample: "周日晚上在书桌旁，语文抄写还差两行孩子一直低头转笔，我喉咙发紧、想到又要熬到十点，声音一下子拔高，孩子把笔一放扭头不说话。",
    dismissLabel: "已了解，开始写",
  },
  supportive_review: {
    explainerId: "T-02",
    videoUrl: "",
    steps: [],
    writingPrompt: "",
    vagueExample: "",
    goodExample: "",
    dismissLabel: "已了解",
  },
  hot_topics_perfectionism: {
    explainerId: "SA-10",
    videoUrl: "",
    steps: [],
    writingPrompt: "",
    vagueExample: "",
    goodExample: "",
    dismissLabel: "已了解",
  },
  program_exam_anxiety: {
    explainerId: "T-03",
    videoUrl: "",
    steps: [],
    writingPrompt: "",
    vagueExample: "",
    goodExample: "",
    dismissLabel: "已了解",
  },
  program_sleep_health: {
    explainerId: "SA-20",
    videoUrl: "",
    steps: [],
    writingPrompt: "",
    vagueExample: "",
    goodExample: "",
    dismissLabel: "已了解",
  },
};

function getPageGuide(key) {
  const directRoute = getExplainerRoute(key);
  const base = PAGE_COMPANION_GUIDES[key] || (directRoute ? { explainerId: directRoute.sectionId, videoUrl: "", steps: [], writingPrompt: "", vagueExample: "", goodExample: "", dismissLabel: "已了解" } : PAGE_COMPANION_GUIDES.diary_free);
  const route = getExplainerRoute(base.explainerId) || directRoute;
  return {
    ...base,
    explainerId: (route && route.sectionId) || base.explainerId || "",
    courseId: route ? route.courseId : "",
    sectionId: route ? route.sectionId : "",
    courseUrl: route ? route.courseUrl : "",
    title: (route && route.title) || base.title || "看 1 分钟动画说明",
    durationLabel: (route && route.durationLabel) || base.durationLabel || "约 1 分钟",
    steps: Array.isArray(base.steps) ? base.steps.slice() : [],
  };
}

const CONCRETE_CUE_RE = /(今天|昨天|刚才|昨晚|早上|中午|下午|晚上|周[一二三四五六日天]|点|分钟|小时|作业|书桌|客厅|卧室|厨房|学校|老师|孩子|儿子|女儿|爸爸|妈妈|老人|手机|电视|平板|游戏|吃饭|晚饭|睡觉|起床|出门|橡皮|卷子|考试|催|喊|吼|哭|沉默|关门|摔|顶嘴|问|说|看|写|做|聊|停|走|听|呼吸)/;
const VAGUE_EMOTION_RE = /^(很|好|太|特别|非常|真的|有点|总是|老是|一直|今天|最近|感觉|觉得|心里|情绪|心情)?(烦|烦躁|焦虑|崩溃|累|好累|疲惫|生气|发火|恼火|难受|委屈|无力|无语|沮丧|低落|压力大|压力很大|不开心|不好|很糟|糟糕|没耐心|控制不住|紧张|慌|着急|愧疚|自责|难过|郁闷|不知道|怎么办|吵架了|又吵架了|没做好|不够好)[了啊呀吧呢。！!，,、\s]*$/;

function cleanExcerpt(text, maxLen = 46) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen)}…` : normalized;
}

function checkWritingQuality(text) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  const compactLen = normalized.replace(/[，。！？、；：“”‘’（）().,!?;:\s]/g, "").length;
  const hasConcreteCue = CONCRETE_CUE_RE.test(normalized);
  const looksVagueOnly = VAGUE_EMOTION_RE.test(normalized);

  const needsDetail = compactLen < 12 || (looksVagueOnly && !hasConcreteCue) || (compactLen < 18 && !hasConcreteCue);

  if (!needsDetail) {
    return {
      needsDetail: false,
      title: "",
      message: "",
      refineLabel: "补一句",
      submitAnywayLabel: "先这样提交",
    };
  }

  return {
    needsDetail: true,
    title: "愿意再多补一句具体小事吗？",
    message: compactLen < 12
      ? "你已经把此刻的感受记下来了。如果想让后面的回应更贴近刚才的画面，可以补一句具体发生了什么（比如几点、在哪件小事上卡住）；现在不想多写，先这样提交也完全可以。"
      : "看得出此刻情绪已经涌上来了。如果愿意，可以顺手补一句“当时在做什么、谁说了什么”，会更容易看见卡点；要是现在很累，直接先这样提交也没关系。",
    refineLabel: "补一句",
    submitAnywayLabel: "先这样提交",
  };
}

function resolveIntensityScore(options = {}) {
  if (!options || typeof options !== "object") return 0;
  const raw = options.intensity !== undefined && options.intensity !== null
    ? options.intensity
    : (options.mood_score !== undefined && options.mood_score !== null ? options.mood_score : options.moodScore);
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

function formatHotlineForUi(entry) {
  if (!entry || typeof entry !== "object") return null;
  return {
    name: entry.official_name || entry.name || "",
    official_name: entry.official_name || entry.name || "",
    number: entry.number || entry.dial || "",
    dial: entry.dial || entry.number || "",
    desc: entry.summary || entry.desc || "",
    summary: entry.summary || entry.desc || "",
    hours: entry.hours || "",
  };
}

const DEFAULT_CRISIS_HOTLINES = ["12356", "120", "110", "12338"]
  .map((num) => formatHotlineForUi(OFFICIAL_HOTLINES_DK09[num]))
  .filter(Boolean);

const DEFAULT_CRISIS_IMMEDIATE_STEPS = [
  "先停下当前书写，放下手机或任何可能造成伤害的物品，立刻离开冲突现场。",
  "优先保障孩子与自身安全，尽快请身边可信任的家人、亲友或邻居接手照看孩子。",
  "全国统一心理援助热线：12356（24 小时，可随时拨打获得专业心理支持）。",
  "医疗急救：120（如有人受伤或存在生命危险，请立即拨打）。",
  "紧急报警：110（如存在即时人身安全威胁，请立即报警）。",
  "全国妇联妇女维权公益服务热线：12338（家庭暴力与妇女儿童维权支持）。",
];

function collectWritingText(raw) {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) return raw.map(collectWritingText).filter(Boolean).join("\n");
  if (!raw || typeof raw !== "object") return "";
  const candidateFields = [
    "text",
    "free_text",
    "raw_text",
    "rawText",
    "event_description",
    "eventDescription",
    "thought",
    "automatic_thought",
    "automaticThought",
    "behavior",
    "note",
    "question",
    "assessment_question",
    "content",
  ];
  const parts = [];
  const seen = new Set();
  for (let i = 0; i < candidateFields.length; i += 1) {
    const val = String(raw[candidateFields[i]] || "").trim();
    if (val && !seen.has(val)) {
      seen.add(val);
      parts.push(val);
    }
  }
  return parts.join("\n");
}

function resolveOptionalTemperature(rawInput) {
  if (!rawInput || typeof rawInput !== "object") return undefined;
  const raw = rawInput.temperature !== undefined && rawInput.temperature !== null
    ? rawInput.temperature
    : (rawInput.intensity !== undefined && rawInput.intensity !== null
      ? rawInput.intensity
      : (rawInput.mood_score !== undefined && rawInput.mood_score !== null ? rawInput.mood_score : rawInput.moodScore));
  if (raw === undefined || raw === null || raw === "") return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) return undefined;
  const rounded = Math.round(num);
  if (rounded < 0 || rounded > 10) return undefined;
  return rounded;
}

function buildOfflineRiskPayload(rawInput) {
  const normalizedText = collectWritingText(rawInput)
    .replace(/[^\S\n]+/g, " ")
    .trim();
  const payload = { text: normalizedText };
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const temperature = resolveOptionalTemperature(rawInput);
    if (temperature !== undefined) payload.temperature = temperature;
    if (typeof rawInput.scene_cluster === "string" && rawInput.scene_cluster) {
      payload.scene_cluster = rawInput.scene_cluster;
    }
    if (rawInput.scene_flags !== undefined) payload.scene_flags = rawInput.scene_flags;
    if (rawInput.assessments !== undefined) payload.assessments = rawInput.assessments;
    if (rawInput.assessment !== undefined) payload.assessment = rawInput.assessment;
    if (rawInput.assessment_item_signal !== undefined) {
      payload.assessment_item_signal = rawInput.assessment_item_signal;
    }
  }
  return payload;
}

function detectLocalCrisisRisk(rawInput) {
  const payload = buildOfflineRiskPayload(rawInput);
  const riskAssessment = evaluateOfflineRisk(payload);
  const detected = riskAssessment.risk_tier === "high";
  const categories = Array.isArray(riskAssessment.matched_subtypes)
    ? riskAssessment.matched_subtypes.slice()
    : [];
  const matches = (Array.isArray(riskAssessment.matched_rule_ids) ? riskAssessment.matched_rule_ids : [])
    .map((ruleId) => ({
      ruleId,
      category: riskAssessment.risk_subtype,
      subtype: riskAssessment.risk_subtype,
    }));

  return {
    detected,
    needsConfirmation: Boolean(riskAssessment.needs_confirmation),
    riskTier: riskAssessment.risk_tier,
    riskSubtype: riskAssessment.risk_subtype,
    categories,
    matches,
    risk_assessment: riskAssessment,
  };
}

function buildLocalSafetyGuidance(remoteGuidance, riskAssessment) {
  const guidance = remoteGuidance && typeof remoteGuidance === "object" ? remoteGuidance : {};
  const assessment = riskAssessment && typeof riskAssessment === "object" ? riskAssessment : null;
  const remoteSteps = Array.isArray(guidance.immediate_steps)
    ? guidance.immediate_steps.filter(Boolean)
    : (Array.isArray(guidance.steps) ? guidance.steps.filter(Boolean) : []);
  const stepsText = remoteSteps.join(" ");
  const hasAllHotlines = ["12356", "120", "110", "12338"].every((num) => stepsText.includes(num));
  const assessmentSteps = assessment && Array.isArray(assessment.immediate_steps)
    ? assessment.immediate_steps.filter(Boolean)
    : [];
  const mergedSteps = remoteSteps.length && hasAllHotlines
    ? remoteSteps.slice()
    : (assessmentSteps.length ? assessmentSteps.slice() : DEFAULT_CRISIS_IMMEDIATE_STEPS.slice());

  const defaultMessage = "识别到当前表达可能涉及自伤、失控伤童或现实人身安全风险。请先停下当前书写，立刻离开冲突现场，优先保障孩子与自身安全，并立即联系身边可信任的成年人或直接拨打求助热线（全国统一心理援助热线 12356、医疗急救 120、紧急报警 110、全国妇联妇女维权公益服务热线 12338）。";
  const rawMessage = String(guidance.message || "").trim();
  const message = rawMessage
    ? (["12356", "120", "110", "12338"].every((num) => rawMessage.includes(num))
      ? rawMessage
      : `${rawMessage} 请先停下当前书写，立刻离开冲突现场，优先保障孩子与自身安全，并可随时拨打 12356（心理援助）、120（急救）、110（报警）或 12338（全国妇联妇女维权公益服务热线）。`)
    : (assessment && assessment.risk_tier === "high" && assessment.safe_response
      ? assessment.safe_response
      : defaultMessage);

  const assessmentHotlines = assessment && Array.isArray(assessment.hotlines_ordered) && assessment.hotlines_ordered.length
    ? assessment.hotlines_ordered.map(formatHotlineForUi).filter(Boolean)
    : [];
  const remoteHotlines = Array.isArray(guidance.hotlines) && guidance.hotlines.length
    ? guidance.hotlines.map(formatHotlineForUi).filter(Boolean)
    : [];
  const hotlines = assessmentHotlines.length
    ? assessmentHotlines
    : (remoteHotlines.length ? remoteHotlines : DEFAULT_CRISIS_HOTLINES.map((item) => ({ ...item })));

  return {
    title: String(guidance.title || "").trim() || (assessment && assessment.headline) || "先停下当前书写，安全放在第一位",
    message,
    steps: mergedSteps,
    immediate_steps: mergedSteps.slice(),
    hotlines,
  };
}

function buildMicroStep({ kind, scene, intensity, mood_score, moodScore, text }) {
  const numIntensity = resolveIntensityScore({ intensity, mood_score, moodScore });
  const source = `${scene || ""} ${text || ""}`;

  if (numIntensity >= 8) {
    return "此刻情绪热度偏高，先不急着复盘对错。放下手机 30 秒，慢慢吸气 4 秒、吐气 6 秒，喝一口温水，等胸口松下来一点再决定下一句怎么说。";
  }
  if (/作业|写字|学习|考试|卷子/.test(source)) {
    return "今晚不用急着把所有题催完，试着只给孩子一个二选一的小起点（比如“先做这两道，还是先歇五分钟再开始？”），说完把身体退后半步。";
  }
  if (/睡|晚|熬夜|刷牙|洗澡/.test(source)) {
    return "睡前卡住时，先提前 5 分钟轻声预告一次，再把催促换成一句陪伴句（“我们一起把最后一件事收完就躺下”），只试这一个切换。";
  }
  if (/手机|平板|游戏|电视|屏幕/.test(source)) {
    return "收手机前先站到孩子身旁看 10 秒他在玩什么，再平静提醒约定时间，比隔着房间喊两遍更容易接住。";
  }
  if (/出门|迟到|穿衣|早/.test(source)) {
    return "明天早上提前把最容易卡壳的一件小事（比如穿鞋或装书包）放到前一晚睡前花 1 分钟准备好，替明早留出一口气。";
  }
  if (kind === "ta_issue" || kind === "ta_question") {
    return "今晚不用急着找到完整答案，只要在下次心里突然绷紧时，默默对自己说一句“我刚才又被这个念头勾住了”，先认出它就算迈出一步。";
  }
  if (kind === "ta_recent_event") {
    return "今晚回看刚才这个片段时，只找一个小细节：下一次同样画面刚冒头的前 3 秒，我能先停下来喘口气的地方在哪里。";
  }
  return "今晚睡前给自己留 1 分钟，把手机放到一旁，轻声告诉自己一句“今天扛了这么多事，我已经很用心了”，再慢慢休息。";
}

function buildEffortNotice({ kind, text, thought, behavior, intensity, mood_score, moodScore }) {
  const combined = `${text || ""} ${thought || ""} ${behavior || ""}`;
  if (resolveIntensityScore({ intensity, mood_score, moodScore }) >= 7) {
    return "在情绪已经冲到这么高的时候，你没有任由自责或火气一直滚大，而是停下来把它写进纸面——这本身就是你在替自己和孩子踩刹车。";
  }
  if (/忍|停|呼吸|收住|没喊|没骂|安静|退开/.test(combined)) {
    return "哪怕心里已经很急，你刚才其实悄悄留出了一小段缓冲，没有让情绪完全接管，这份克制背后是你很珍惜和孩子的关系。";
  }
  if (/担心|怕|希望|想帮|照顾|作业|睡/.test(combined)) {
    return "藏在焦急和紧绷下面的，其实是你一直想把孩子照顾好、怕事情失控的那份用心——你在发力，不是因为做得差，而是因为太在乎。";
  }
  if (kind === "ta_issue" || kind === "ta_question") {
    return "你没有把这件事简单归结成“我不够好”或“孩子不听话”，而是愿意把它写成一句可以慢慢理解的问题，这已经是在给关系松绑。";
  }
  if (kind === "ta_recent_event") {
    return "把具体片段照实记下来需要勇气，你刚才悄悄发力的地方，是敢于回看那几十秒而不急着攻击自己。";
  }
  return "在忙碌和疲惫里，你还是愿意停下两分钟如实看见自己的感受，没有把情绪闷着硬扛，这本身就是很稳的自我照料。";
}

function buildMirrorSentence({ kind, scene, emotion, intensity, mood_score, moodScore, text }) {
  const excerpt = cleanExcerpt(text, 44);
  const resolvedIntensity = resolveIntensityScore({ intensity, mood_score, moodScore });
  const scenePrefix = scene ? `在“${scene}”这件事里，` : "";
  const emotionSuffix = emotion
    ? `心里涌起的是“${emotion}”${resolvedIntensity > 0 ? `（强度 ${resolvedIntensity}/10）` : ""}`
    : "";

  if (kind === "ta_issue" || kind === "ta_question") {
    return excerpt
      ? `我看见你写下最想弄清楚的是：“${excerpt}”。这句话背后装着你这段时间一直在反复琢磨、也很耗神的地方。`
      : "你已经把这段时间反复在心里打转的问题放到了纸面上。";
  }
  if (kind === "ta_recent_event") {
    return excerpt
      ? `我看见你记下了刚才那个具体片段：“${excerpt}”。把画面定格在这里，我们就能一起看清当时是什么一下子把弦绷紧了。`
      : "你已经把最近一次容易卡住的片段如实记下来了。";
  }
  if (excerpt && emotionSuffix) {
    return `${scenePrefix}你记下了“${excerpt}”，当时${emotionSuffix}。那一刻确实很容易让人一下子紧绷起来。`;
  }
  if (excerpt) {
    return `${scenePrefix}你记下了“${excerpt}”。能把这一小段经过如实放进纸面，已经让这团情绪有了一个落脚处。`;
  }
  return "你已经把此刻的感受记下来了，不用急着马上整理完美。";
}

function evaluateWritingAndBuildFeedback(input = {}) {
  const options = typeof input === "string" ? { text: input } : (input && typeof input === "object" ? input : {});
  const combinedText = collectWritingText(options);
  const primaryText = String(options.text || combinedText || "").trim();
  const crisisResult = detectLocalCrisisRisk(options);
  const riskAssessment = crisisResult.risk_assessment;

  if (crisisResult.detected) {
    return {
      source: "local",
      crisisIntercept: true,
      crisisCategories: crisisResult.categories,
      safetyGuidance: buildLocalSafetyGuidance(null, riskAssessment),
      needsConfirmation: false,
      confirmationCard: null,
      qualityCheck: {
        needsDetail: false,
        title: "",
        message: "",
        refineLabel: "补一句",
        submitAnywayLabel: "先这样提交",
      },
      feedback: null,
      boundaryNote: SHORT_DISCLAIMER,
      risk_assessment: riskAssessment,
    };
  }

  const normalizedOptions = {
    ...options,
    text: primaryText,
    intensity: resolveIntensityScore(options),
  };
  const qualityCheck = checkWritingQuality(primaryText);
  const feedback = {
    quote: cleanExcerpt(primaryText, 56),
    mirror: buildMirrorSentence(normalizedOptions),
    effort: buildEffortNotice(normalizedOptions),
    microStep: buildMicroStep(normalizedOptions),
  };
  return {
    source: "local",
    crisisIntercept: false,
    crisisCategories: [],
    safetyGuidance: null,
    needsConfirmation: Boolean(riskAssessment.needs_confirmation),
    confirmationCard: riskAssessment.confirmation_card || null,
    qualityCheck,
    feedback,
    boundaryNote: "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。",
    risk_assessment: riskAssessment,
  };
}

async function requestWritingFeedback(api, options = {}) {
  const local = evaluateWritingAndBuildFeedback(options);
  const combinedText = collectWritingText(options);
  const text = String((options && options.text) || combinedText || "").trim();
  if (!text || !api || typeof api.evaluateWritingFeedback !== "function") {
    return local;
  }
  try {
    const resolvedMood = resolveIntensityScore(options);
    const remote = await api.evaluateWritingFeedback({
      text,
      scene: (options && options.scene) || "",
      mood_score: resolvedMood > 0 ? resolvedMood : undefined,
      context: {
        kind: (options && options.kind) || "",
        note: [(options && options.thought) || "", (options && options.behavior) || ""].filter(Boolean).join(" "),
      },
    });
    if (!remote || typeof remote !== "object") return local;

    const resolvedAssessment = (remote.risk_assessment && typeof remote.risk_assessment === "object")
      ? remote.risk_assessment
      : local.risk_assessment;

    if (remote.crisis_intercept) {
      return {
        source: "remote",
        crisisIntercept: true,
        crisisCategories: (resolvedAssessment && Array.isArray(resolvedAssessment.matched_subtypes) && resolvedAssessment.matched_subtypes.length)
          ? resolvedAssessment.matched_subtypes.slice()
          : (local.crisisCategories || []),
        safetyGuidance: buildLocalSafetyGuidance(remote.safety_guidance, resolvedAssessment),
        needsConfirmation: false,
        confirmationCard: null,
        qualityCheck: { needsDetail: false, title: "", message: "", refineLabel: "补一句", submitAnywayLabel: "先这样提交" },
        feedback: null,
        boundaryNote: remote.boundary_notice || SHORT_DISCLAIMER,
        risk_assessment: resolvedAssessment,
      };
    }

    if (local.crisisIntercept) {
      return local;
    }

    const rQuality = remote.quality_check || {};
    const rResp = remote.response || {};
    const qualityCheck = rQuality.needs_gentle_followup
      ? {
          needsDetail: true,
          title: "愿意再多补一句具体小事吗？",
          message: stripInternalCodes(rQuality.gentle_followup) || local.qualityCheck.message,
          refineLabel: "补一句",
          submitAnywayLabel: "先这样提交",
        }
      : {
          needsDetail: false,
          title: "",
          message: "",
          refineLabel: "补一句",
          submitAnywayLabel: "先这样提交",
        };

    return {
      source: "remote",
      crisisIntercept: false,
      crisisCategories: [],
      safetyGuidance: null,
      needsConfirmation: Boolean(resolvedAssessment && resolvedAssessment.needs_confirmation),
      confirmationCard: (resolvedAssessment && resolvedAssessment.confirmation_card) || null,
      qualityCheck,
      feedback: {
        quote: local.feedback.quote,
        mirror: stripInternalCodes(rResp.mirror || remote.mirror) || local.feedback.mirror,
        effort: stripInternalCodes(rResp.pattern || remote.pattern) || local.feedback.effort,
        microStep: stripInternalCodes(rResp.micro_step || remote.micro_step) || local.feedback.microStep,
      },
      boundaryNote: stripInternalCodes(remote.boundary_notice) || local.boundaryNote,
      risk_assessment: resolvedAssessment,
    };
  } catch (error) {
    return local;
  }
}

function splitCaptionLines(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const matched = cleaned.match(/[^。！？；\n]+[。！？；\n]?/g);
  const parts = (matched || []).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : [cleaned];
}

// 温和语音朗读封装：有音频源走 wx.createInnerAudioContext，无音频源或播放失败时自动切换柔和定时字幕降级。
function createGentleSpeaker() {
  let audioCtx = null;
  let timer = null;
  let speaking = false;
  let playToken = 0;

  function clearSubtitleTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function destroyAudio() {
    if (audioCtx) {
      const ctx = audioCtx;
      audioCtx = null;
      try {
        ctx.stop();
        ctx.destroy();
      } catch (error) {
        // 忽略释放阶段异常
      }
    }
  }

  function stop(onStateChange) {
    playToken += 1;
    clearSubtitleTimer();
    destroyAudio();
    const wasSpeaking = speaking;
    speaking = false;
    if (wasSpeaking && typeof onStateChange === "function") {
      onStateChange({ speaking: false, subtitle: "", mode: "" });
    }
  }

  function startSubtitleFallback(text, onStateChange, token) {
    if (token !== playToken) return;
    clearSubtitleTimer();
    const lines = splitCaptionLines(text);
    if (!lines.length) {
      speaking = false;
      if (typeof onStateChange === "function") onStateChange({ speaking: false, subtitle: "", mode: "" });
      return;
    }
    speaking = true;
    let index = 0;
    if (typeof onStateChange === "function") {
      onStateChange({ speaking: true, subtitle: lines[0], mode: "subtitle" });
    }
    if (token !== playToken) return;
    timer = setInterval(() => {
      if (token !== playToken) {
        clearSubtitleTimer();
        return;
      }
      index += 1;
      if (index >= lines.length) {
        clearSubtitleTimer();
        speaking = false;
        if (typeof onStateChange === "function") {
          onStateChange({ speaking: false, subtitle: "", mode: "" });
        }
        return;
      }
      if (typeof onStateChange === "function") {
        onStateChange({ speaking: true, subtitle: lines[index], mode: "subtitle" });
      }
    }, 2400);
  }

  function play({ audioUrl = "", text = "", onStateChange }) {
    stop();
    playToken += 1;
    const token = playToken;
    const cleanUrl = String(audioUrl || "").trim();
    if (cleanUrl && typeof wx !== "undefined" && typeof wx.createInnerAudioContext === "function") {
      try {
        const ctx = wx.createInnerAudioContext();
        audioCtx = ctx;
        ctx.src = cleanUrl;
        speaking = true;
        if (typeof onStateChange === "function") {
          onStateChange({ speaking: true, subtitle: splitCaptionLines(text)[0] || "", mode: "audio" });
        }
        if (token !== playToken) {
          destroyAudio();
          return;
        }
        ctx.onEnded(() => {
          if (token !== playToken) return;
          stop(onStateChange);
        });
        ctx.onError(() => {
          if (token !== playToken) return;
          destroyAudio();
          startSubtitleFallback(text, onStateChange, token);
        });
        ctx.play();
        return;
      } catch (error) {
        destroyAudio();
      }
    }
    startSubtitleFallback(text, onStateChange, token);
  }

  return {
    play,
    stop,
    isSpeaking: () => speaking,
    destroy: () => stop(),
  };
}

module.exports = {
  EXPLAINER_COURSE_ROUTES,
  WORKSHEET_EXPLAINER_MAP,
  buildCourseEpisodeUrl,
  getExplainerRoute,
  getWorksheetExplainerRoute,
  stripInternalCodes,
  buildScaleGuideObject,
  fetchScaleExplainer,
  loadScaleExplainerGuide,
  fetchWorkshopVideoUrl,
  getPageGuide,
  checkWritingQuality,
  detectLocalCrisisRisk,
  buildLocalSafetyGuidance,
  DEFAULT_CRISIS_HOTLINES,
  evaluateWritingAndBuildFeedback,
  requestWritingFeedback,
  createGentleSpeaker,
  resolveOfflineConfirmation,
  RULE_BUNDLE_HASH,
};
