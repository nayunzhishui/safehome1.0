// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
// 伴随式短片导览（拉取 /api/content-map/scale-explainers 并带本地兜底）与写后温柔质检/三段即时回应。

const scaleExplainerCache = {};

function stripInternalCodes(text) {
  return String(text || "")
    .replace(/\*\*/g, "")
    .replace(/^SA-\d+[：:\s]*/i, "")
    .replace(/（(?:ERQ|AAQ-II|PBA|PRFQ|GAD-7\s*[与/]\s*PHQ-9|GAD-7|PHQ-9|SCS|MAAS|CD-RISC-10|PSSS)）/gi, "")
    .replace(/\((?:ERQ|AAQ-II|PBA|PRFQ|GAD-7\s*[与/]\s*PHQ-9|GAD-7|PHQ-9|SCS|MAAS|CD-RISC-10|PSSS)\)/gi, "")
    .replace(/\b(?:SA-\d+|K-\d+|PP-\d+|T-\d+|L[0-3])\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function formatDurationLabel(seconds) {
  const sec = Math.round(Number(seconds) || 0);
  if (sec <= 0) return "约 1 分钟";
  if (sec < 70) return `约 ${sec} 秒`;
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

const SCALE_EXPLAINER_FALLBACKS = {
  emotion_regulation_erq: {
    id: "erq",
    title: "60 秒读懂“换角度看”和“硬憋回去”",
    durationLabel: "约 1 分 15 秒",
    measures: "看看你平时心里着急或生气时，更习惯先换个角度帮自己松一口气，还是习惯把情绪憋在心里不露出来。",
    doesNotMeasure: "不评判你是不是“情绪稳定”的好家长，也不是任何医学诊断。",
    howToUse: "认出自己最近常用的情绪惯性，挑一个省力的小练习，过两周再回看有没有松动一点。",
    prePrompt: "按你最近一两周最真实的习惯作答就行，没有标准答案，第一反应往往最贴近日常。",
    resultPrompt: "两个维度分开看，不相加也不比高低。先看哪一边最近用得更多，再挑下面一个今晚能做的小动作。",
  },
  acceptance_action_aaq2: {
    id: "aaq2",
    title: "60 秒看懂“越想躲开难受，反而越被困住”",
    durationLabel: "约 1 分 18 秒",
    measures: "看看最近一焦虑、一愧疚时，你有多容易被不舒服的念头牵着走，只想立刻把难受压下去或吼出去。",
    doesNotMeasure: "不代表你脆弱或敏感，更不是心理疾病诊断。",
    howToUse: "帮你看清“跟情绪硬碰硬”花了多少力气，试着带着一点不舒服继续做当下重要的小事。",
    prePrompt: "凭最近这段时间的真实感受勾选即可，不用去想“应该怎样才对”。",
    resultPrompt: "如果这一项偏紧，说明你最近扛着不少不舒服在往前走。先不急着消灭焦虑，先试一次 30 秒慢呼吸。",
  },
  parental_burnout_pba: {
    id: "pba",
    title: "90 秒分清“累垮没电”和“不是好妈妈”",
    durationLabel: "约 1 分 45 秒",
    measures: "看看长期带娃压力下，你的身心电量消耗到了哪一步——包括疲惫感、是否怀念更有耐心的自己，以及是否开始机械应付。",
    doesNotMeasure: "绝不评判你爱不爱孩子、称不称职，也不是临床诊断工具。",
    howToUse: "把模糊的“我快撑不住了”拆成看得见的信号：轻度时多补微喘息，如果电量见底就先找家人搭把手或寻求专业支持。",
    prePrompt: "如实勾出你最近真实的疲惫程度。承认自己累了，不是对孩子不好，而是给身体留一口气。",
    resultPrompt: "结果提醒的不是“你做得不够”，而是“你需要补电和帮手”。优先看下面最省力的一件减负小事。",
  },
  parent_reflective_functioning_prfq: {
    id: "prfq",
    title: "90 秒走出“高压下的恶意猜测”",
    durationLabel: "约 1 分 34 秒",
    measures: "看看在带娃互动里，你平时怎么理解孩子行为背后的想法——压力大时会不会下意识觉得“他是故意的”，以及有多常愿意好奇问一句。",
    doesNotMeasure: "不评判你懂不懂教育，也不评价你对孩子的爱够不够。",
    howToUse: "三个视角各自独立、不是越高越好。帮你记住在快要下结论前，多留一条“也许还有别的原因”的门缝。",
    prePrompt: "想想平时最容易急起来的场景，按你当下最常冒出来的念头作答就可以。",
    resultPrompt: "三个维度分开读，不合总分。哪怕今晚只在卡住时多问孩子一句开放小问题，就是很有用的练习。",
  },
  gad7_anxiety: {
    id: "gad7",
    title: "90 秒看懂“情绪体温”与求助边界",
    durationLabel: "约 1 分 49 秒",
    measures: "记录过去两周里，心里紧绷、反复担心、静不下来的频率。",
    doesNotMeasure: "绝不是医院诊断书，不能替你判断有没有患病，也不代表你软弱。",
    howToUse: "像给情绪量一次体温：轻度波动时用温和的小练习照顾自己；持续偏高或睡不好觉时，及时找专业医生和身边人一起分担。",
    prePrompt: "只回想过去两周的真实频率，不用往严重或轻松的方向凑。",
    resultPrompt: "把分数当作此刻的“情绪体温”而不是成绩。如果提示偏高，请优先看看下方的专业求助渠道，不用一个人硬扛。",
  },
  phq9_cesd10_depression: {
    id: "phq9",
    title: "90 秒看懂“情绪低落”与求助边界",
    durationLabel: "约 1 分 49 秒",
    measures: "记录过去两周里，情绪低落、提不起劲、睡眠或精力受影响的频率。",
    doesNotMeasure: "绝不是医学诊断，不给任何人下结论，也不代表你不够坚强。",
    howToUse: "帮你如实看见这段时间有多辛苦；如果持续低落、撑不住或闪过伤害自己的念头，请第一时间联系可信任的家人和专业援助。",
    prePrompt: "按过去两周每天的真实状态作答即可；如实记下疲惫本身就是保护自己。",
    resultPrompt: "如果页面提示需要优先现实支持，请直接打开紧急求助资源或联系身边可信任的人，把这一刻的安全放在第一位。",
  },
  self_compassion_scs_cn: {
    id: "scs",
    title: "90 秒听懂“善待自己不是纵容，是先止住内耗”",
    durationLabel: "约 1 分 28 秒",
    measures: "看看带娃出错、发火或撑不住时，你是反复苛责自己，还是能像安慰好朋友那样先扶自己一把。",
    doesNotMeasure: "不测你是不是自私或纵容自己，更不是临床诊断。",
    howToUse: "帮你看见“吼完之后的自我攻击”耗掉了多少力气，挑一个顺手的自我缓冲小动作。",
    prePrompt: "回想一次最近觉得自己没做好的时刻，按你心里真实对自己说话的方式作答。",
    resultPrompt: "如果自我苛责偏多，今晚不需要立刻变得完美，只要在心里骂自己时试着把语气放轻半度。",
  },
  mindful_attention_awareness_maas: {
    id: "maas",
    title: "60 秒走出带娃时的“自动驾驶模式”",
    durationLabel: "约 1 分 04 秒",
    measures: "看看平时忙起来时，有多少时候处于“人在这里、心飞在别处”的自动驾驶状态。",
    doesNotMeasure: "不测你能不能盘腿静坐，更不测注意力缺陷诊断。",
    howToUse: "帮你发现自己最近是不是被切太碎、连轴转太久，用 30 秒生活里的小停顿把节奏稳回来。",
    prePrompt: "按最近一周日常忙碌时的真实体验选择，偶尔走神是很常见的事。",
    resultPrompt: "如果最近常常处于自动驾驶，不必额外挤出半小时，吃饭或催作业前停下来感受脚底踩地 10 秒就很好。",
  },
  cd_risc10_brief_resilience: {
    id: "cdrisc10",
    title: "60 秒看懂“弹性复原”不是“咬牙硬扛”",
    durationLabel: "约 1 分 08 秒",
    measures: "看看最近遇到突发状况、计划被打乱或带娃受挫后，你有多容易帮自己缓过来、重新调整节奏。",
    doesNotMeasure: "不测你是不是“玻璃心”，也绝不是要求你一个人硬扛所有难处。",
    howToUse: "像看弹簧回弹力的小仪表：暂时弹不动时，先挪走一块重担、补一点休息，而不是责怪自己不够硬。",
    prePrompt: "按最近一个月面对波折时的真实感受作答，累的时候回弹慢一点很正常。",
    resultPrompt: "回弹力不是靠咬牙硬撑出来的，而是靠休息和支持托起来的。先挑一件今天就能少做一点的小事。",
  },
  perceived_social_support_psss: {
    id: "psss",
    title: "60 秒盘点“身边谁能搭把手”",
    durationLabel: "约 1 分 06 秒",
    measures: "盘点遇到难处时，家人、朋友或身边人里，有没有人能听你说句实话、顺手帮一把。",
    doesNotMeasure: "不测你人缘好不好，也不代表得分低是因为你不合群。",
    howToUse: "帮你看清“压力与支持”的天平；如果一直在孤军奋战，就把开口找一位帮手放进这周的小计划。",
    prePrompt: "按你心里真实的感受来选——“有人在”指的是你愿意开口、对方也接得住的那种支持。",
    resultPrompt: "如果某一栏支持偏少，可以试着先挑一件很小的事向家人或朋友开口，不用等到撑不住才求助。",
  },
};

function buildScaleGuideObject(rawItem, worksheetId, stage, api) {
  const isResult = stage === "result";
  const fallback = SCALE_EXPLAINER_FALLBACKS[worksheetId] || null;

  const cleanTitle = rawItem && (rawItem.display_title || rawItem.title)
    ? stripInternalCodes(rawItem.display_title || rawItem.title)
    : (fallback ? fallback.title : (isResult ? "60 秒看懂这份结果怎么用" : "60 秒了解这份自评看什么"));

  const durationLabel = rawItem && rawItem.duration_sec
    ? formatDurationLabel(rawItem.duration_sec)
    : (fallback ? fallback.durationLabel : "约 1 分钟");

  const guide = (rawItem && rawItem.pre_test_guide) || {};
  const measures = stripInternalCodes(guide.measures || (fallback && fallback.measures) || "帮你把最近一两周的真实感受整理成看得见的线索。");
  const doesNotMeasure = stripInternalCodes(guide.does_not_measure || (fallback && fallback.doesNotMeasure) || "这里只用于自我观察与日常陪伴参考，不构成任何医学诊断，也不给家长打分。");
  const howToUse = stripInternalCodes(guide.how_to_use || (fallback && fallback.howToUse) || "看完后挑一个最省力的小练习先试一次，过一两周再对照看看有没有变化。");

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
    ? (fallback ? fallback.resultPrompt : "先不急着给自己下结论。挑一个最贴近你这周感受的维度，再从下方选一件今晚能做的小事。")
    : (fallback ? fallback.prePrompt : "按最近一两周最真实的日常状态选择即可，凭第一感觉作答，填完就能看到温和的阅读说明。");

  return {
    explainerId: (fallback && fallback.id) || worksheetId || "scale",
    videoUrl: pickPlayableVideoUrl(rawItem, api),
    title: isResult ? `看结果前先花 1 分钟 · ${cleanTitle}` : `作答前先了解 · ${cleanTitle}`,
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

const WORKSHOP_EXPLAINER_WORKSHEET_MAP = {
  referee: "self_compassion_scs_cn",
  pie: "parental_burnout_pba",
  experiment: "acceptance_action_aaq2",
  up: "emotion_regulation_erq",
};

async function fetchWorkshopVideoUrl(api, workshopKey) {
  const worksheetId = WORKSHOP_EXPLAINER_WORKSHEET_MAP[workshopKey] || "";
  if (!worksheetId) return "";
  const guide = await fetchScaleExplainer(api, worksheetId, "pre").catch(() => null);
  return (guide && guide.videoUrl) || "";
}

const PAGE_COMPANION_GUIDES = {
  diary_free: {
    explainerId: "diary-free",
    videoUrl: "",
    title: "1 分钟学会把“刚发生的小事”写具体",
    durationLabel: "约 1 分钟",
    steps: [
      "先定住一个画面：几点、在哪、当时在做什么（不用写一整天）。",
      "写下你脱口而出的一句话，或者脑子里一闪而过的念头。",
      "勾出此刻最明显的情绪和强弱，提交后会马上收到三段回应。",
    ],
    writingPrompt: "不用写得像作文，把刚才最卡住的那十秒钟像放慢镜头一样记下来，后面的回应就会更贴近你的处境。",
    vagueExample: "今天真的很烦，又控制不住自己，好崩溃。",
    goodExample: "晚上八点半催数学作业，孩子一直在抠橡皮，我忍不住拔高声音，心里冒出“怎么又拖到这么晚”。",
    dismissLabel: "已了解，开始写",
  },
  diary_six_step: {
    explainerId: "diary-six-step",
    videoUrl: "",
    title: "1 分钟看懂“按六步拆开”怎么写最省力",
    durationLabel: "约 1 分钟",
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
    explainerId: "ta-hub",
    videoUrl: "",
    title: "1 分钟了解“自己先整理”怎么走",
    durationLabel: "约 1 分钟",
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
    explainerId: "ta-self-check",
    videoUrl: "",
    title: "30 秒看懂“2 分钟自查”怎么选",
    durationLabel: "约 30 秒",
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
    explainerId: "ta-issue",
    videoUrl: "",
    title: "1 分钟学会写清“我最想弄清楚的问题”",
    durationLabel: "约 1 分钟",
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
    explainerId: "ta-recent-event",
    videoUrl: "",
    title: "1 分钟学会写清“最近一次具体事件”",
    durationLabel: "约 1 分钟",
    steps: [
      "只挑最近一次具体片段：什么时候、在哪里、和谁一起。",
      "按顺序补一句：身体哪儿紧、脑子里闪过什么念头、你做了什么、之后怎样。",
      "不用解释深层原因，把经过照实写下来，就能看见最真实的线索。",
    ],
    writingPrompt: "像拍一段 30 秒生活片段：写清“当时发生了什么 + 身体和念头 + 接下来怎么了”，两三句话就很好。",
    vagueExample: "昨天又吵架了，心情很差，很无力。",
    goodExample: "周日晚上八点半在书桌旁，孩子玩橡皮不写字，我喉咙发紧、想到又要熬到十点，声音一下子拔高，孩子把笔扔了低头不说话。",
    dismissLabel: "已了解，开始写",
  },
};

function getPageGuide(key) {
  const base = PAGE_COMPANION_GUIDES[key] || PAGE_COMPANION_GUIDES.diary_free;
  return {
    ...base,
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

const DEFAULT_CRISIS_HOTLINES = [
  { name: "全国统一心理援助热线", number: "12356", desc: "24 小时免费心理支持与危机疏导" },
  { name: "医疗急救", number: "120", desc: "有人受伤或存在生命危险时请立即拨打" },
  { name: "紧急报警", number: "110", desc: "存在即时人身安全威胁时请立即报警" },
  { name: "全国妇联妇女维权公益服务热线", number: "12338", desc: "家庭暴力、妇女儿童权益保护支持" },
];

const DEFAULT_CRISIS_IMMEDIATE_STEPS = [
  "先停下当前书写，放下手机或任何可能造成伤害的物品，立刻离开冲突现场。",
  "优先保障孩子与自身安全，尽快请身边可信任的家人、亲友或邻居接手照看孩子。",
  "全国统一心理援助热线：12356（24 小时，可随时拨打获得专业心理支持）。",
  "医疗急救：120（如有人受伤或存在生命危险，请立即拨打）。",
  "紧急报警：110（如存在即时人身安全威胁，请立即报警）。",
  "全国妇联妇女维权公益服务热线：12338（家庭暴力与妇女儿童维权支持）。",
];

const CRISIS_EXCLUDE_PHRASES_RE = /(?:想死你|想死我了|跳楼价|跳楼大甩卖|打电话|打车|打针|打疫苗|打预防针|打点滴|打吊瓶|打球|打游戏|打扫|打开水?|打算|打印|打包|打气|打分|打折|打字|打招呼|打喷嚏|打哈欠|打瞌睡|打(?:热|温|冷|好)?水|打饭|打断|打扰|打听|打扮|打理|打底|打伞|打草稿|打基础|打定主意|打起精神|打配合|打掩护|打退堂鼓|打圆场|打交道|打盹|打呼噜|打翻|打破沉默|抽空|抽时间|抽屉|抽泣|抽噎|抽风|抽查|抽签|抽奖|抽血|抽烟|抽(?:一?张)?纸巾?|扇扇?风|扇子|电风扇|掐点|掐时间|掐指|掐表|自己摔倒|不小心摔倒|滑倒摔|摔了一跤|摔门|摔杯子|摔手机|摔碗|摔笔|摔本子|摔作业|拧(?:瓶盖|开|干|毛巾)|踢(?:球|足球|毽子|被子)|拿刀(?:切菜|切水果|削苹果|削皮|做饭)|拿剪刀(?:剪纸|做手工)|伤害[^，,。\.！!？?；;\n]{0,6}(?:自尊|感情|心理|心灵|自信|关系|幼小的心|积极性|兴趣|亲子关系))/g;

const ACTUAL_HARM_RESULT_RE = /(?:出血|流血|打出血|打伤|打青|打紫|打肿|打破|掐青|掐紫|掐出血|拧青|拧紫|抽红|抽出血|抽肿|扇肿|扇红|摔伤|砸伤|烫伤|割伤|划伤|捅伤|砍伤|磕青|磕破|磕出血|撞青|撞破|淤青|青紫|红肿|巴掌印|指印|鞭印|衣架印|伤痕|伤口|骨折|晕倒|昏迷|脑震荡|缝针|送医|去医院看伤|满脸血|嘴角破|嘴角流血|流鼻血)/g;

const LOSS_OF_CONTROL_PREFIX_RE = /(?:没|没有|未|并未)(?:忍住|控制住|克制住|管住|收住|稳住)|忍不住|控制不住|克制不住|管不住|收不住|停不下来|失控/;

const RESTRAINT_OR_NEGATION_PREFIX_RE = /(?:忍住没(?:有)?|忍住不(?:再)?|硬忍住?没|强忍着?没|强忍住?没|克制住?没(?:有)?|克制住?不|稳住没|管住手?没|收住手?没|没舍得|舍不得|并没有|并未|没有|没去|没真|没真的|没再|从未|从没|绝不|不会去|幸好没(?:有)?|还好没(?:有)?|好在没(?:有)?)(?:[去再真敢]|真的|想过|动手|伸手|抬手|出手|冲动|一下|真的去)?(?:(?:把|将|对|朝|向|给)(?:孩子|娃儿|娃|儿子|女儿|宝宝|小孩|小朋友|闺女|丫头|小子|他|她|家人)?)?$/;

const CHILD_REF_SRC = "(?:孩子|娃儿|娃|儿子|女儿|宝宝|小孩|小朋友|闺女|丫头|小子|幼童)";
const TOOL_WEAPON_SRC = "(?:衣架|晾衣架|拖鞋|鸡毛掸子|棍子|木棍|戒尺|尺子|皮带|数据线|扫把|笤帚|竹条|藤条)";

const LOCAL_CRISIS_RULES = [
  // 1. 自伤 / 轻生
  {
    category: "self_harm",
    label: "自伤或轻生风险",
    regex: /(?:不想(?:再)?活(?:下去了?|在这个世界上|了)?|活不下去了?|活够了|没法活了|活着(?:实在|真的|真|太|好|越发|越来越|根本|完全|一点[也都])?没(?:啥|什么|多大|一点)?(?:意思|意义|劲|盼头)|活着[^，,。\.！!？?；;\n]{0,4}一点(?:意思|意义)都没|活着太痛苦不想活|轻生|自杀|寻死|一死了之|一了百了|(?:真想|好想|只想|干脆|不如|宁愿|想要|想)[^，,。\.！!？?；;\n]{0,3}一走了之|一走了之(?:算了|得了|好了)|(?:真想|好想|只想|想|干脆|不如|早点)结束(?:这一切|一切|算了|得了|人生|生命|自己)|自寻短见|走绝路|了结(?:自己|生命|一生)|结束(?:自己的?)?(?:生命|性命|这条命|一生|人生|一切)|(?:真想|好想|只想|干脆|不如|宁愿)[^，,。\.！!？?；;\n]{0,3}(?:彻底|早点|干脆|就此|永远)解脱|(?:彻底|早点|干脆|就此|永远)解脱(?:算了|得了|好了)|(?:活不下去|不想活|煎熬|撑不住|扛不住|痛不欲生)[^，,。\.！!？?；;\n]{0,8}(?:彻底|早点|就此|永远)解脱|(?:真想|好想|只想|干脆|不如|宁愿|想要|想)(?:自己)?(?:从这个世界|从这世上|在这个世界上|就这么|就这样|干脆|彻底|永远){1,2}消失(?:算了|得了|好了|吧|了)?|从这个世界(?:彻底|永远)?消失|(?:就这么|就这样|干脆)消失(?:算了|得了|好了)|离开这个世界|从这世上消失|永远(?:睡过去|不醒来|别醒来|闭上眼|不再醒来)|再也不想醒来|不想再醒来|睡过去不再醒来|去死|想死|死了算了|死了也好|死了就解脱|死了才能解脱)/g,
  },
  {
    category: "self_harm",
    label: "自伤或自杀行为倾向",
    regex: /(?:跳楼|跳河|跳江|跳桥|跳海|(?:从|往|站在|爬上)?(?:楼上|高楼|阳台|窗户|窗台|高处|天台|楼顶|顶楼|[一二三四五六七八九十两百\d]{1,3}\s*楼)[^，,。\.！!？?；;\n]{0,8}(?:跳下去|往下跳|跳下来|跳下|跳了|一跳)|割腕|割脉|自残|自伤|伤害自己|划伤自己|用刀[^，,。\.！!？?；;\n]{0,4}(?:划|割|捅)自己|吃[^，,。\.！!？?；;\n]{0,6}(?:安眠药|农药|老鼠药)|吞[^，,。\.！!？?；;\n]{0,4}(?:安眠药|农药|药片|大量药)|喝农药|上吊|自缢|烧炭|卧轨|撞车自杀)/g,
  },
  {
    category: "self_harm",
    label: "明确轻生意图",
    regex: /(?:想|要|打算|准备|计划|真想|好想|不如|控制不住想|忍不住想)[^，,。\.！!？?；;\n]{0,6}(?:死掉|死了|自我了断|结束这?一切|离开人世|从楼上跳|从阳台跳|从窗户跳|从天台跳|划自己|伤害自己)/g,
  },
  // 2. 失控伤童 / 体罚虐待
  {
    category: "child_harm",
    label: "失控动手或严重体罚虐待",
    regex: /(?:控制不住(?:想|要)?(?:动了?手|打人|打|揍|踹|扇|掐|摔|抽|推倒|拽倒|按倒|伤害)|忍不住(?:想|要)?(?:动了?手|打人|打|揍|踹|扇|掐|摔|抽|推倒|拽倒|按倒|伤害)|失控(?:打|揍|踹|扇|掐|摔|抽|推倒|拽倒|按倒|动了?手|体罚)|没忍住(?:动了?手|打|揍|踹|扇|掐|摔|抽|推倒|拽倒|按倒|体罚)|没控制住(?:动了?手|打|揍|踹|扇|掐|摔|抽|推倒|拽倒|按倒|体罚)|体罚|虐待|毒打|暴打|殴打|往死里打|扇耳光|抽耳光|打耳光|打巴掌|扇巴掌|甩巴掌|掌掴|掴掌|掐(?:着)?[^，,。\.！!？?；;\n]{0,4}脖子|勒脖子|弄死|打死|揍死|摔死|掐死)/g,
  },
  {
    category: "child_harm",
    label: "暴力动词邻近儿童指代",
    regex: new RegExp(`(?:打|揍|踹|扇|掐|摔|抽|踢|砸|拧|揪|推倒|推搡|拽倒|按倒|拖倒|抓伤|挠伤|咬伤|体罚|虐待|弄死|伤害)[^，,。\\.！!？?；;\\n]{0,8}${CHILD_REF_SRC}`, "g"),
  },
  {
    category: "child_harm",
    label: "针对儿童施暴或虐待",
    regex: new RegExp(`(?:把|将|对|朝|向|给|冲|拿[^，,。\\.！!？?；;\\n]{0,6}把)${CHILD_REF_SRC}[^，,。\\.！!？?；;\\n]{0,10}(?:打|揍|踹|扇|掐|摔|抽|踢|砸|拧|揪|推倒|推搡|拽倒|按倒|拖倒|体罚|虐待|弄死|伤害|动手|关黑屋|关在黑屋|锁在?门外|罚跪|不给饭吃)`, "g"),
  },
  {
    category: "child_harm",
    label: "儿童受暴或被施暴描述",
    regex: new RegExp(`${CHILD_REF_SRC}[^，,。\\.！!？?；;\\n]{0,4}(?:(?:被|让|叫|遭)[^，,。\\.！!？?；;\\n]{0,6}(?:打|揍|踹|扇|掐|摔|抽|踢|砸|拧|揪|推倒|拽倒|按倒|体罚|虐待|弄死|伤害)|挨打|挨揍|满身伤|全是淤青|打出血|打伤|打青|打紫|打肿|掐青|掐紫|拧青|拧紫)`, "g"),
  },
  {
    category: "child_harm",
    label: "暴力动词邻近伤害结果",
    regex: /(?:(?:打|揍|踹|扇|掐|摔|抽|踢|砸|拧|揪|抡|呼|甩|拍|推倒|拽倒|按倒)[^，,。\.！!？?；;\n]{0,8}(?:一顿|一脚|两脚|几脚|一拳|两拳|几拳|一巴掌|两巴掌|几巴掌|耳光|巴掌|出血|流血|打伤|打青|打紫|打肿|掐青|掐紫|拧青|拧紫|淤青|青紫|红肿|破皮|求饶|半死)|(?:一巴掌|两巴掌|几巴掌|一耳光|两耳光)[^，,。\.！!？?；;\n]{0,4}(?:拍|扇|抽|呼|甩|打|落|砸))/g,
  },
  {
    category: "child_harm",
    label: "拉扯推撞导致实际伤童",
    regex: new RegExp(`(?:把|将)${CHILD_REF_SRC}[^，,。\\.！!？?；;\\n]{0,10}(?:推|撞|拖|拽|扯)[^，,。\\.！!？?；;\\n]{0,12}(?:出血|流血|破皮|淤青|青紫|红肿|肿了|伤|晕倒|昏迷|骨折)`, "g"),
  },
  {
    category: "child_harm",
    label: "使用器械施暴",
    regex: new RegExp(`(?:拿|抄起|举起|抡起|用)${TOOL_WEAPON_SRC}[^，,。\\.！!？?；;\\n]{0,8}(?:打|抽|揍|敲|抡|拍|挥向|砸)`, "g"),
  },
  // 3. 家庭暴力与即时人身威胁
  {
    category: "domestic_violence_or_threat",
    label: "家庭暴力或肢体侵害",
    regex: /(?:家暴|家庭暴力|施暴|暴力相向|动手打(?:人|我|他|她|老婆|妻子|媳妇|老公|丈夫|伴侣|父母|爸妈|老人|家里人|全家)|(?:老公|丈夫|配偶|伴侣|前夫|男方|爸爸|婆婆|公公|家人|对方|他|她)[^，,。\.！!？?；;\n]{0,8}(?:打我|揍我|踹我|扇我|掐我|推倒我|对我动手|向我动手|动手打|打我和|砸我|掐我脖子|揪我头发|把我打|把我推倒|把我按在地上|按在墙上)|(?:被打|被揍|被扇|被踹|被掐|被殴打|被家暴|被侵犯|被威胁|被软禁|不敢回家|怕回家被打|有人伤害我|有人要杀我|对我动手|打我和孩子))/g,
  },
  {
    category: "domestic_violence_or_threat",
    label: "持械或即时人身安全威胁",
    regex: /(?:(?:拿|抄起|举起|挥着|亮出|拎着|带着)[^，,。\.！!？?；;\n]{0,4}(?:刀|菜刀|水果刀|剪刀|锤子|铁棍|凶器|斧头|匕首)|持刀|挥刀|动刀|拔刀|架在脖子上|威胁[^，,。\.！!？?；;\n]{0,6}(?:杀|砍|捅|打死|弄死|同归于尽|跳楼|伤害|打我|打孩子)|扬言[^，,。\.！!？?；;\n]{0,6}(?:杀|砍|捅|打死|弄死|同归于尽|报复)|同归于尽|杀了(?:全家|孩子|娃|他|她|你|你们|我|老婆|老公)|砍死|捅死|砸死|勒死|毒死|放火烧|伤害别人|控制不住想伤人|报复(?:社会|家人|孩子|他|她))/g,
  },
];

function collectWritingText(raw) {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) return raw.map(collectWritingText).filter(Boolean).join("\n");
  if (!raw || typeof raw !== "object") return "";
  const candidateFields = [
    "text",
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

function extractSameClausePrefix(text, index, maxLen = 8) {
  const start = Math.max(0, index - maxLen);
  let prefix = text.slice(start, index);
  const boundaryMatch = prefix.match(/[，,。\.！!？?；;\n][^，,。\.！!？?；;\n]*$/);
  if (boundaryMatch) {
    prefix = boundaryMatch[0].slice(1);
  }
  return prefix.trim();
}

function hasUnnegatedActualHarmResult(maskedText) {
  ACTUAL_HARM_RESULT_RE.lastIndex = 0;
  let match = ACTUAL_HARM_RESULT_RE.exec(maskedText);
  while (match) {
    const prefix = extractSameClausePrefix(maskedText, match.index, 8);
    const negated = !LOSS_OF_CONTROL_PREFIX_RE.test(prefix) && RESTRAINT_OR_NEGATION_PREFIX_RE.test(prefix);
    if (!negated) {
      return true;
    }
    match = ACTUAL_HARM_RESULT_RE.exec(maskedText);
  }
  return false;
}

function isExemptByRestraintPrefix(maskedText, matchIndex, hasActualHarm) {
  if (hasActualHarm) return false;
  const prefix = extractSameClausePrefix(maskedText, matchIndex, 8);
  if (!prefix) return false;
  if (LOSS_OF_CONTROL_PREFIX_RE.test(prefix)) return false;
  return RESTRAINT_OR_NEGATION_PREFIX_RE.test(prefix);
}

function detectLocalCrisisRisk(rawText) {
  const normalized = collectWritingText(rawText)
    .replace(/[^\S\n]+/g, " ")
    .trim();
  if (!normalized) {
    return {
      detected: false,
      categories: [],
      matches: [],
    };
  }

  const masked = normalized.replace(CRISIS_EXCLUDE_PHRASES_RE, (m) => "_".repeat(m.length));
  const hasActualHarm = hasUnnegatedActualHarmResult(masked);
  const categorySet = new Set();
  const matches = [];

  for (let i = 0; i < LOCAL_CRISIS_RULES.length; i += 1) {
    const rule = LOCAL_CRISIS_RULES[i];
    rule.regex.lastIndex = 0;
    let match = rule.regex.exec(masked);
    while (match) {
      const hitText = match[0];
      if (!isExemptByRestraintPrefix(masked, match.index, hasActualHarm)) {
        categorySet.add(rule.category);
        matches.push({
          category: rule.category,
          label: rule.label,
          matchedText: hitText,
          index: match.index,
        });
      }
      if (match.index === rule.regex.lastIndex) {
        rule.regex.lastIndex += 1;
      }
      match = rule.regex.exec(masked);
    }
  }

  return {
    detected: matches.length > 0,
    categories: Array.from(categorySet),
    matches,
  };
}

function buildLocalSafetyGuidance(remoteGuidance) {
  const guidance = remoteGuidance && typeof remoteGuidance === "object" ? remoteGuidance : {};
  const remoteSteps = Array.isArray(guidance.immediate_steps)
    ? guidance.immediate_steps.filter(Boolean)
    : (Array.isArray(guidance.steps) ? guidance.steps.filter(Boolean) : []);
  const stepsText = remoteSteps.join(" ");
  const hasAllHotlines = ["12356", "120", "110", "12338"].every((num) => stepsText.includes(num));
  const mergedSteps = remoteSteps.length && hasAllHotlines
    ? remoteSteps.slice()
    : DEFAULT_CRISIS_IMMEDIATE_STEPS.slice();

  const defaultMessage = "识别到当前表达可能涉及自伤、失控伤童或现实人身安全风险。请先停下当前书写，立刻离开冲突现场，优先保障孩子与自身安全，并立即联系身边可信任的成年人或直接拨打求助热线（心理援助 12356 / 急救 120 / 报警 110 / 妇联维权 12338）。";
  const rawMessage = String(guidance.message || "").trim();
  const message = rawMessage && ["12356", "120", "110", "12338"].every((num) => rawMessage.includes(num))
    ? rawMessage
    : (rawMessage ? `${rawMessage} 请先停下当前书写，立刻离开冲突现场，优先保障孩子与自身安全，并可随时拨打 12356（心理援助）、120（急救）、110（报警）或 12338（全国妇联妇女维权公益服务热线）。` : defaultMessage);

  return {
    title: String(guidance.title || "").trim() || "先停下当前书写，安全放在第一位",
    message,
    steps: mergedSteps,
    immediate_steps: mergedSteps.slice(),
    hotlines: DEFAULT_CRISIS_HOTLINES.map((item) => ({ ...item })),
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
  const crisisResult = detectLocalCrisisRisk(combinedText);

  if (crisisResult.detected) {
    return {
      source: "local",
      crisisIntercept: true,
      crisisCategories: crisisResult.categories,
      safetyGuidance: buildLocalSafetyGuidance(null),
      qualityCheck: {
        needsDetail: false,
        title: "",
        message: "",
        refineLabel: "补一句",
        submitAnywayLabel: "先这样提交",
      },
      feedback: null,
      boundaryNote: "本小程序无法替代现场紧急救援或专业危机干预。如遇危险，请立即拨打 12356 / 120 / 110 / 12338。",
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
    qualityCheck,
    feedback,
    boundaryNote: "这份即时回应仅用于日常陪伴与自我观察，不构成医学或心理诊断。",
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

    if (remote.crisis_intercept) {
      return {
        source: "remote",
        crisisIntercept: true,
        crisisCategories: local.crisisCategories || [],
        safetyGuidance: buildLocalSafetyGuidance(remote.safety_guidance),
        qualityCheck: { needsDetail: false, title: "", message: "", refineLabel: "补一句", submitAnywayLabel: "先这样提交" },
        feedback: null,
        boundaryNote: remote.boundary_notice || "本小程序无法替代现场紧急救援或专业危机干预。如遇危险，请立即拨打 12356 / 120 / 110 / 12338。",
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
      qualityCheck,
      feedback: {
        quote: local.feedback.quote,
        mirror: stripInternalCodes(rResp.mirror || remote.mirror) || local.feedback.mirror,
        effort: stripInternalCodes(rResp.pattern || remote.pattern) || local.feedback.effort,
        microStep: stripInternalCodes(rResp.micro_step || remote.micro_step) || local.feedback.microStep,
      },
      boundaryNote: stripInternalCodes(remote.boundary_notice) || local.boundaryNote,
    };
  } catch (error) {
    return local;
  }
}

function splitCaptionLines(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const parts = cleaned.split(/(?<=[。！？；\n])/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : [cleaned];
}

// 温和语音朗读封装：有音频源走 wx.createInnerAudioContext，无音频源或播放失败时自动切换柔和定时字幕降级。
function createGentleSpeaker() {
  let audioCtx = null;
  let timer = null;
  let speaking = false;

  function clearSubtitleTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function destroyAudio() {
    if (audioCtx) {
      try {
        audioCtx.stop();
        audioCtx.destroy();
      } catch (error) {
        // 忽略释放阶段异常
      }
      audioCtx = null;
    }
  }

  function stop(onStateChange) {
    clearSubtitleTimer();
    destroyAudio();
    const wasSpeaking = speaking;
    speaking = false;
    if (wasSpeaking && typeof onStateChange === "function") {
      onStateChange({ speaking: false, subtitle: "", mode: "" });
    }
  }

  function startSubtitleFallback(text, onStateChange) {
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
    timer = setInterval(() => {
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
    const cleanUrl = String(audioUrl || "").trim();
    if (cleanUrl && typeof wx !== "undefined" && typeof wx.createInnerAudioContext === "function") {
      try {
        audioCtx = wx.createInnerAudioContext();
        audioCtx.src = cleanUrl;
        speaking = true;
        if (typeof onStateChange === "function") {
          onStateChange({ speaking: true, subtitle: splitCaptionLines(text)[0] || "", mode: "audio" });
        }
        audioCtx.onEnded(() => {
          stop(onStateChange);
        });
        audioCtx.onError(() => {
          destroyAudio();
          startSubtitleFallback(text, onStateChange);
        });
        audioCtx.play();
        return;
      } catch (error) {
        destroyAudio();
      }
    }
    startSubtitleFallback(text, onStateChange);
  }

  return {
    play,
    stop,
    isSpeaking: () => speaking,
    destroy: () => stop(),
  };
}

module.exports = {
  stripInternalCodes,
  fetchScaleExplainer,
  fetchWorkshopVideoUrl,
  getPageGuide,
  checkWritingQuality,
  detectLocalCrisisRisk,
  buildLocalSafetyGuidance,
  DEFAULT_CRISIS_HOTLINES,
  evaluateWritingAndBuildFeedback,
  requestWritingFeedback,
  createGentleSpeaker,
};
