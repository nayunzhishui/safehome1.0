// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
// 养育完美主义六屏与四套交互微练（Figma 8vocq2yUvjQavYpaxGotPs · 717:6）本地状态与共享文案配置。
// 九宫格 9 格与待临床审校门禁与 content/parenting_perfectionism_grid.json、content/training_cards.json 保持同源一致。

const {
  isLoggedIn,
  getAuthUser,
  captureAuthSession,
  isCurrentAuthSession,
} = require("./authGuard");

const STORAGE_KEYS = {
  selfCheck: "safehome:perfectionismSelfCheck",
  practiceLogs: "safehome:perfectionismPracticeLogs",
  latestThought: "safehome:perfectionismLatestThought",
  pieSnapshots: "safehome:perfectionismPieSnapshots",
  refereeRewrites: "safehome:perfectionismRefereeRewrites",
  coolDownNotes: "safehome:perfectionismCoolDownNotes",
  ruleRewrites: "safehome:perfectionismRuleRewrites",
  bedtimeClosures: "safehome:perfectionismBedtimeClosures",
  tonightPhrases: "safehome:tonightPhrases",
  customSwapCards: "safehome:customSwapCards",
  savedKnowledgeCardIds: "safehome:savedKnowledgeCardIds",
  readKnowledgeCardIds: "safehome:readKnowledgeCardIds",
  childStage: "safehome:perfectionismChildStage",
  workshopMastery: "safehome:perfectionismWorkshopMastery",
  ifThenAnchors: "safehome:perfectionismIfThenAnchors",
  effectivePhrases: "safehome:perfectionismEffectivePhrases",
  preventionNotes: "safehome:perfectionismPreventionNotes",
  repairRecords: "safehome:ppRepairRecords",
  selfCheckHistory: "safehome:perfectionismSelfCheckHistory",
  customScenes: "safehome:perfectionismCustomScenes",
  cloudVersion: "safehome:perfectionismCloudVersion",
  cloudDirty: "safehome:perfectionismCloudDirty",
  cloudState: "safehome:perfectionismCloudState",
};

const PENDING_CLINICAL_BANNER_TEXT = "内部访谈预览（待临床审校）";

const PENDING_CLINICAL_CARD_IDS = [
  "pp_grid_checkin",
  "pp_value_basket",
  "pp_inner_referee",
  "pp_six_part_slice",
  "pp_error_three_layers",
  "pp_safe_micro_experiment",
  "pp_rule_to_guide",
  "pp_conflict_repair_3step",
  "pp_comparison_cooldown",
  "pp_low_risk_handoff",
];

const SELF_CHECK_GRID_META = {
  schema: "safehome.parenting-perfectionism-grid.v1",
  version: "2026.11-l0-grid-v1",
  serviceLevel: "L0",
  displayName: "养育完美主义九宫格自检（非计分）",
  reviewStatus: "pending_clinical_review",
  governanceReviewStatus: "manual_review_required",
  enabledForProduction: false,
  openingTitle: "保留用心，松动完美",
  openingCopy: "想把孩子照顾好，本身是一份很珍贵的用心。下面 9 个画面不是给你打分，也不是给你贴“完美主义父母”标签；请只勾选最近让你觉得紧绷或消耗的日常瞬间，再选出 1–2 格作为本周最想松动的一小步。",
  focusPrompt: "不需要一次全改，先圈出此刻最耗神、最想先松动一点的 1–2 个格子。",
  boundaryNotice: "这里用于梳理日常养育里最耗神的几个瞬间，帮助聚焦眼下最想松动的一小处。",
};

// 与 content/parenting_perfectionism_grid.json 的 cells 逐条同源对齐（1~9 格）。
const SELF_CHECK_TILES = [
  ["pp_cell_01_outcome_self_worth", 1, 1, "小岔子就怀疑自己", "孩子作业错几道、辅食没按表吃，心里转眼冒出“我这个家长又搞砸了”。", "把“这次小事没按计划走”和“我不是好父母”绑在一起，是很多用心家长最容易消耗的起点。", ["pp_grid_checkin", "pp_error_three_layers"]],
  ["pp_cell_02_public_crying_shame", 1, 2, "公开场合怕被评判", "孩子在商场哭闹或在家长群出小状况，第一反应是脸上发烫、担心别人觉得我没教好。", "社会对“完美父母”的隐性期待，会让人在公共场合把孩子情绪瞬间转化成自己的羞耻警报。", ["pp_six_part_slice", "pp_error_three_layers"]],
  ["pp_cell_03_bedtime_self_replay", 1, 3, "睡前反复回放失误", "哪怕今天九件事都顺，只因晚上吼了一句，躺下反复回放把前九件全划掉。", "大脑在疲惫时容易给唯一一次失误打上聚光灯，同时把一整天的稳定付出静音。", ["pp_inner_referee", "pp_conflict_repair_3step"]],
  ["pp_cell_04_homework_micro_correct", 2, 1, "忍不住处处纠偏接管", "看到孩子涂改作业、练琴错拍或做事慢，手忍不住伸过去改对或替他重做。", "看到不工整就想帮他修好，常是高压下想替孩子免于受挫的保护反射，而非恶意控制。", ["pp_safe_micro_experiment", "pp_rule_to_guide"]],
  ["pp_cell_05_rigid_must_list", 2, 2, "立满“必须”清单", "营养、作息、陪伴、情绪每项都立满“必须达标”，破例一次就像全盘失守。", "没有例外条款的死规条，在精力满格时像动力，在疲惫那晚就会变成压垮自己的石头。", ["pp_rule_to_guide", "pp_safe_micro_experiment"]],
  ["pp_cell_06_single_value_basket", 2, 3, "价值全押在娃表现上", "孩子状态好我才敢松口气，孩子一卡壳我就整天焦虑、完全没法安心休息。", "在乎孩子没有错，但把全部自我价值放进同一个篮子，会让孩子的一点起伏都变成自己的地震。", ["pp_value_basket", "pp_grid_checkin"]],
  ["pp_cell_07_work_parenting_squeeze", 3, 1, "职场育儿都要满分", "白天工作不敢松懈，晚上回家还要全程高质量陪伴，累到透支也不敢喊停。", "职场和家庭两头都按满分标准拉满，并不是个人毅力不够，而是现实精力客观有限。", ["pp_value_basket", "pp_rule_to_guide"]],
  ["pp_cell_08_suppress_then_explode", 3, 2, "一直忍到爆发又内疚", "明明很委屈很累却逼自己必须温柔，憋到顶不住吼完又在自责和更严厉间摇摆。", "靠硬忍维持“完美温柔”往往会蓄满火药；真正护住亲子关系的是提前降压和事后修复。", ["pp_six_part_slice", "pp_conflict_repair_3step"]],
  ["pp_cell_09_family_handoff_fear", 3, 3, "标准不同不敢放手", "觉得伴侣或长辈带得不够细致、怕出岔子，最后把事全揽在自己手里又累又孤单。", "分工温差常夹着真实照护压力与社会期待，不必把全家的担子都归因成自己心态不够好。", ["pp_safe_micro_experiment", "pp_value_basket"]],
].map(([id, row, col, title, prompt, normalizedNote, mappedCardIds]) => ({
  id, row, col, title, shortTitle: title, label: title, prompt, normalizedNote,
  mappedCardIds, cardId: mappedCardIds[0], reviewStatus: "pending_clinical_review", enabledForProduction: false,
}));

function getMiniProgramEnvVersion(envVersionOverride) {
  if (typeof envVersionOverride === "string" && envVersionOverride.trim()) {
    return envVersionOverride.trim().toLowerCase();
  }
  try {
    if (typeof wx !== "undefined" && typeof wx.getAccountInfoSync === "function") {
      const accountInfo = wx.getAccountInfoSync();
      const envVersion = accountInfo && accountInfo.miniProgram && accountInfo.miniProgram.envVersion;
      if (typeof envVersion === "string" && envVersion.trim()) {
        return envVersion.trim().toLowerCase();
      }
    }
  } catch (error) {
    // 忽略非小程序或低版本基础库异常，回退为 develop
  }
  return "develop";
}

function canShowPendingClinicalContent(envVersionOverride) {
  const envVersion = getMiniProgramEnvVersion(envVersionOverride);
  if (envVersion === "release") {
    return {
      envVersion,
      allowed: false,
      showPreviewBanner: false,
      previewBannerText: "",
      blockedNotice: "该专项练习审校中，敬请期待。",
    };
  }
  return {
    envVersion,
    allowed: true,
    showPreviewBanner: true,
    previewBannerText: PENDING_CLINICAL_BANNER_TEXT,
    blockedNotice: "",
  };
}

function isPendingClinicalCard(cardOrId) {
  if (!cardOrId) return false;
  if (typeof cardOrId === "string") {
    const id = cardOrId.trim();
    return Boolean(id) && (PENDING_CLINICAL_CARD_IDS.includes(id) || id.startsWith("pp_"));
  }
  if (typeof cardOrId === "object") {
    const id = String(cardOrId.id || "").trim();
    if (cardOrId.review_status === "pending_clinical_review" || cardOrId.reviewStatus === "pending_clinical_review") {
      return true;
    }
    if (cardOrId.enabled_for_production === false || cardOrId.enabledForProduction === false) {
      return true;
    }
    if (cardOrId.type === "parent_perfectionism") {
      return true;
    }
    return Boolean(id) && (PENDING_CLINICAL_CARD_IDS.includes(id) || id.startsWith("pp_"));
  }
  return false;
}

// 高投入养育群体全年龄段学段切换（覆盖 0–18 岁全年龄段，不限制孩子年龄）
const CHILD_STAGE_OPTIONS = [
  { id: "all", shortLabel: "通用", label: "通用养育", ageRange: "全年龄段" },
  { id: "preschool", shortLabel: "学龄前", label: "学龄前 0–6 岁", ageRange: "0–6 岁" },
  { id: "primary", shortLabel: "小学", label: "小学阶段", ageRange: "小学" },
  { id: "teen", shortLabel: "初高中", label: "初高中青春期", ageRange: "初高中" },
];

const toExps = (rows) => rows.map(([id, label, worry]) => ({ id, label, worry }));
const CHILD_STAGE_PROFILES = {
  all: {
    id: "all", shortLabel: "通用", label: "通用养育", ageRange: "全年龄段",
    audienceNote: "面向高教育投入、高责任感家长：想把孩子照顾好是珍贵的用心，不必把“是不是好父母”押在每一次情绪波动或小岔子上。",
    triggerScene: "孩子突然哭闹、拖延或出现状态起伏时，心里转眼冒出“都是我没带好”，紧接着把所有小事都算成自己的失职。",
    refereeThought: "刚才又没稳住语气，我怎么连这点小事都处理不好，真不是个合格的父母。",
    gentleReframe: "刚才那一刻我确实累了、绷紧了，这只说明我此刻需要缓一口气，不抹掉我这一整天的用心照顾。",
    friendComfort: "你今天已经连轴转了一整天，刚才急了一下很正常，缓过来再跟孩子补一句也完全来得及。",
    selfCheckFocusNote: "覆盖全年龄段养育日常：不需要一次全改，先圈出最近最让你心里一紧的 1–2 个瞬间。",
    microExperiments: toExps([
      ["all_stain", "衣服上留一点小污渍，今晚不反复擦", "担心：会被觉得邋遢、没把家里打理周全。"],
      ["all_dish", "今晚晚饭少做一个菜，给自己省二十分钟", "担心：家人会觉得我今天敷衍、没照顾周到。"],
      ["all_repair", "跟孩子说一句“刚才我有点急了，现在慢慢来”", "担心：承认自己急了会让孩子觉得我没威信。"],
    ]),
    safeExperiments: toExps([
      ["all_wechat", "给朋友的日常问候只检查一遍就发，不反复重读", "担心：漏了一个字，别人觉得我粗心不靠谱。"],
      ["all_livingroom", "沙发靠垫不必摆齐，今晚保留随手放的样子", "担心：看着乱，像把整个生活都搞砸了。"],
      ["all_meal", "今晚照常准备饭菜，只省去装饰摆盘", "担心：家人觉得我今天不够用心。"],
      ["all_repair", "跟孩子温和说一句“刚才我急了，我们重来一次”", "担心：主动放软语气会让孩子不再听我的。"],
      ["all_note", "自己的日常便笺有一处涂改，不重新誊写", "担心：便笺不整齐，显得自己做事不认真。"],
      ["all_photo", "给自己留一张日常照片，不反复挑选角度", "担心：照片不够好看，这个瞬间就没记好。"],
    ]),
  },
  preschool: {
    id: "preschool", shortLabel: "学龄前", label: "学龄前 0–6 岁", ageRange: "0–6 岁",
    audienceNote: "学龄前重在安全感与生活节律，绘本共读、精细作息与同龄对比，最容易让高投入家长连喘口气都觉得内疚。",
    triggerScene: "绘本共读时孩子坐不住、辅食没按食谱吃、或入睡比计划表晚了半小时，想到别人家孩子习惯规律，心里转眼涌起“是不是耽误了启蒙黄金期”。",
    refereeThought: "绘本没读完、睡觉又晚了半小时，别家娃生活习惯都养得那么好，我是不是把黄金期耽误了？",
    gentleReframe: "0–6 岁孩子的节律本就是波浪式成长，少读两页绘本或晚睡二十分钟，不会抹掉他每天感受到的安稳陪伴。",
    friendComfort: "带着这么小的孩子整天都在消耗体力，今天能把吃喝拉撒安稳接住，你已经做得足够用心了。",
    selfCheckFocusNote: "学龄前常见消耗点：精细作息表破例、绘本/习惯养成对比焦虑，以及公共场合孩子哭闹带来的他人目光。",
    microExperiments: toExps([
      ["pre_toy", "睡前玩具只一起收进大筐，不按颜色大小分类", "担心：不按规矩归类，孩子以后会养成邋遢习惯。"],
      ["pre_book", "今晚绘本只读孩子翻到的两页，不强求读完整本", "担心：没从头读完，今天的亲子阅读启蒙就白费了。"],
      ["pre_outfit", "明天出门让孩子穿自己挑的混搭衣服，不反复劝换", "担心：出门遇到熟人，别人觉得我连穿衣都没打理好。"],
    ]),
    safeExperiments: toExps([
      ["pre_toy", "玩具收到筐里即可，不再按颜色排列", "担心：玩具没有分类，说明我没把生活秩序带好。"],
      ["pre_book", "绘本共读跳过孩子没兴趣的几页，顺着聊五分钟就收尾", "担心：没有按计划读满二十分钟，耽误了语言发展。"],
      ["pre_meal", "照常准备孩子的饭菜，只不做卡通造型摆盘", "担心：没做精致造型，显得我不够用心。"],
      ["pre_handoff", "一起讲故事时，让伴侣用自己的声音演一个角色", "担心：讲法和我不同，故事就不够生动。"],
      ["pre_drawing", "亲子涂鸦画出线时，不擦掉重画", "担心：画面不整齐，今天的活动就没做好。"],
      ["pre_singing", "一起唱熟悉的儿歌时，唱错一句也继续唱", "担心：唱得不准确，孩子会觉得我做得不好。"],
    ]),
  },
  primary: {
    id: "primary", shortLabel: "小学", label: "小学阶段", ageRange: "小学",
    audienceNote: "小学阶段作业订正、书写工整和时间管理天天摆在眼前，高责任感家长最容易把“每道题都改对”扛成自己的考卷。",
    triggerScene: "晚饭后陪写算术题，本子摊开半天只写了三行、讲过几遍的错题又写歪，手忍不住伸过去替他擦掉重写，语气越催越紧。",
    refereeThought: "这么简单的题讲了三遍还错、字也写不工整，我要是不盯紧，以后学习习惯彻底垮了怎么办？",
    gentleReframe: "作业是孩子练手和试错的过程，而不是我的家长考核表。今晚先守住关系不僵，比把每个字擦到完美更重要。",
    friendComfort: "下班回家还要接着盯作业，谁到晚上九点都会心焦。刚才忍不住拔高声音，是因为你太累也太怕他掉队了。",
    selfCheckFocusNote: "小学阶段常见消耗点：作业订正拉锯、忍不住伸手替孩子纠偏，以及对作息时间表的满分执念。",
    microExperiments: toExps([
      ["pri_handwriting", "普通家庭作业容许两个字不够工整，不擦掉让孩子重写", "担心：今天放过两个丑字，以后书写习惯就彻底散了。"],
      ["pri_pause", "看到作业涂改或走神时，先退后半步默数五秒再开口", "担心：不当下提醒纠正，今晚作业要磨蹭到十一点。"],
      ["pri_bag", "只提醒一次核对非必需文具，允许孩子自己整理书包顺序", "担心：我不亲自二次清点，明天漏带东西老师会怪家长。"],
    ]),
    safeExperiments: toExps([
      ["pri_handwriting", "日常练习本里留下两处不够工整的字，不要求擦掉重写", "担心：老师看到字迹不够漂亮，觉得家长在家没管严。"],
      ["pri_group", "在家长群分享一句日常趣事，只看一遍就发", "担心：措辞不够漂亮，显得自己不够仔细。"],
      ["pri_plan", "自己的晚间随手清单写好即可，不反复美化排版", "担心：清单不够整齐，就像自己没有安排好生活。"],
      ["pri_repair", "作业拉扯后跟孩子说一句“刚才我催太急了，歇两分钟再看这一道”", "担心：主动放软语气会让孩子更不把时间当回事。"],
      ["pri_bookmark", "和孩子做一张自用书签，边缘略歪也保留下来", "担心：书签不够精致，这次手工就白做了。"],
      ["pri_bookshelf", "休闲读物放回书架即可，不再按高矮重排", "担心：书架不够齐整，显得家里没有秩序。"],
    ]),
  },
  teen: {
    id: "teen", shortLabel: "初高中", label: "初高中青春期", ageRange: "初高中",
    audienceNote: "青春期孩子追求自主节奏，电子产品拉锯与升学压力叠加，高投入家长常在“想托底”与“怕说错话”之间反复内耗。",
    triggerScene: "孩子回房间关上门、周末多刷了一会儿手机或一次月考成绩波动，心里转眼涌起升学焦虑，想敲门讲道理又怕一句话闹僵。",
    refereeThought: "都快中高考了他还这么不紧不慢，我现在管不住他、沟通也总谈崩，以后考不好全怪我没引导好。",
    gentleReframe: "青春期的自主节奏本就会有摇摆，一次测验或一个周末的松懈定不了人生；留住能对话的门缝，比今晚当下说服他更有力量。",
    friendComfort: "面对半大不小的孩子，既担心他未来又怕说重了伤感情，你夹在中间真的扛了太多无声的压力。",
    selfCheckFocusNote: "初高中常见消耗点：把自我价值押在成绩起伏上、硬忍委屈后情绪爆发，以及对自主节奏与电子产品的不安。",
    microExperiments: toExps([
      ["teen_room", "孩子书桌略乱时，今晚不推门顺手替他整理桌面", "担心：不帮他收好桌面，他学习效率低、越来越散漫。"],
      ["teen_listen", "聊天遇到不认同的小观点，先听完不急着给出“正确建议”", "担心：不急着点破问题，他会以为我默认了错误想法。"],
      ["teen_dinner", "今晚餐桌上不主动提成绩或排名，只聊一件生活日常", "担心：不趁吃饭提醒紧迫感，他会彻底松懈下来。"],
    ]),
    safeExperiments: toExps([
      ["teen_desk", "孩子书桌上的装饰按他喜欢的方式放，不替他对齐", "担心：摆放不整齐，就显得生活没有秩序。"],
      ["teen_one_sentence", "给孩子分享一句轻松的日常见闻，不反复润色措辞", "担心：表达不够好，聊天就会冷场。"],
      ["teen_chat", "刻意留出一顿不谈学习进度的晚饭，只聊彼此轻松的见闻", "担心：不抓住机会督促，进度一落千丈来不及补。"],
      ["teen_repair", "发消息或当面补一句“刚才我焦虑成绩话重了，其实是担心你太累”", "担心：向青春期孩子解释自己的焦虑，以后更没法立规矩。"],
      ["teen_doodle", "自己随手画的小涂鸦有一笔画歪，不重新画", "担心：画得不够好，就没有留下来的价值。"],
      ["teen_album", "家庭相册留一张表情自然的照片，不要求重拍", "担心：照片没有人人都好看，回忆就记录得不够好。"],
    ]),
  },
};

function getChildStageProfile(stageId) {
  const key = String(stageId || "").trim().toLowerCase();
  return CHILD_STAGE_PROFILES[key] || CHILD_STAGE_PROFILES.all;
}

function loadChildStage() {
  const saved = readStorage(STORAGE_KEYS.childStage, "all");
  return CHILD_STAGE_PROFILES[saved] ? saved : "all";
}

function saveChildStage(stageId) {
  const profile = getChildStageProfile(stageId);
  writeStorage(STORAGE_KEYS.childStage, profile.id);
  return profile;
}

const FEATURED_CARDS_FALLBACK = [
  { id: "K-53", title: "总觉得自己不够好，算完美主义吗？", subtitle: "正常吗" },
  { id: "K-54", title: "为什么越逼自己完美，越容易发火？", subtitle: "为什么会这样" },
  { id: "K-55", title: "误解：松动完美就是放任不管", subtitle: "常见误解" },
];

const MICRO_EXPERIMENT_OPTIONS = [
  { id: "stain", label: "衣服上留一点小污渍，不反复擦", worry: "担心：会被说邋遢。" },
  { id: "dish", label: "晚饭少做一个菜", worry: "担心：家人会觉得我没照顾好。" },
  { id: "repair", label: "跟孩子说一句“刚才我急了”", worry: "担心：孩子会觉得我没威信。" },
];

const CUSTOM_SAFE_EXPERIMENT_ID = "custom_safe_exp";

const SAFE_EXPERIMENT_OPTIONS = [
  { id: "wechat", label: "给朋友的日常问候只检查一遍就发", worry: "担心漏字，对方觉得我不靠谱。" },
  { id: "livingroom", label: "沙发靠垫随手放好，不必摆齐", worry: "担心看着乱，像把生活搞砸了。" },
  { id: "meal", label: "晚饭照常准备，只省去装饰摆盘", worry: "担心家人觉得我今天敷衍。" },
  { id: "stain", label: "自己的干净衣服有一点褶皱，不反复熨平", worry: "担心别人觉得我邋遢。" },
  { id: "repair", label: "跟孩子说一句“刚才我急了”", worry: "担心孩子觉得我没威信。" },
  { id: "note", label: "自己的日常便笺有一处涂改，不重新誊写", worry: "担心便笺不整齐，显得自己不认真。" },
];

const PIE_PRESET_ROLES = [
  "职场与专业",
  "朋友与人际",
  "身体与休息",
  "独处喘息",
  "个人兴趣",
];

const PIE_SLICE_COLORS = [
  "#23666E",
  "#4C8B8F",
  "#7AA9A3",
  "#B59F7E",
  "#C98A5B",
  "#6D8394",
];

const PIE_INITIAL_NOW = [
  { id: "mother", label: "养育与陪伴", weight: 65, pct: 65, color: PIE_SLICE_COLORS[0] },
  { id: "work", label: "工作与事务", weight: 20, pct: 20, color: PIE_SLICE_COLORS[1] },
  { id: "rest", label: "身体与休息", weight: 15, pct: 15, color: PIE_SLICE_COLORS[3] },
];

// 保留导出以兼容旧引用；页面中“想松动一点”默认从用户当前的“现在的分配”克隆起调，不硬套标准比例。
const PIE_INITIAL_EASE = PIE_INITIAL_NOW.map((item) => ({ ...item }));

const BODY_TENSION_OPTIONS = [
  "胸口发紧",
  "喉咙发堵",
  "胃部发沉",
  "肩颈僵硬",
  "太阳穴发胀",
  "手心出汗",
];

const GROUNDING_STEPS = [
  "先把双脚平放踩稳地面，感受鞋底或地面托住你。",
  "轻轻垂下肩膀、松开咬紧的牙关，不用急着想接下来怎么说。",
  "看看眼前三件颜色柔和的东西，再慢慢吐出一口长气。",
];

const mkGuide = (explainerId, courseId, title, duration, stepsList, vague, concrete, prompt, dismissLabel) => ({
  explainerId, courseId, sectionId: explainerId,
  courseUrl: `/subpackages/pilot/pages/course-detail/index?id=${courseId}&section=${explainerId}`,
  title, duration, steps: stepsList.map((s, i) => `${i + 1}. ${s}`).join("\n"), stepsList, vague, concrete, prompt, dismissLabel,
});
const WORKSHOP_GUIDES = {
  referee: mkGuide("SA-10", "scale_emotion_stress_explainers", "看 66 秒动画说明：完美主义高标准与不一致感", "约 66 秒", [
    "先把脑子里责备自己的原话点按外化，移进“内在裁判”区，不急着反驳。",
    "拖动音量滑轨把声音拧低（例如从 10 调到 3），可点“温和听一遍”感受语气变化。",
    "选一件低后果小事或补一句具体情境，保存后即可收到三段回应。",
  ], "今天很烦，又没做好。", "九点半催数学作业没忍住拔高声音，脑子里骂“我真没耐心”，外化后把音量拧到 3 格先缓了一口气。", "先点按把那句苛责外化放进裁判区，再拉低音量，在下方补一句具体情境。", "已了解，开始调音"),
  pie: mkGuide("T-04", "guide_miniprogram_walkthrough", "看 95 秒动画示范：价值饼图与微瑕小事", "约 95 秒", [
    "在饼图上直接触摸拖出或点选任意扇区，看看某一块占去大半时的失衡感。",
    "可点击下方角色“切开新一块”，或用“合并两块”把两个相近角色合为一块并自定义命名（总和恒为 100%）。",
    "切换「现在的分配 / 想松动一点」双态对照，在底部写一句你的观察保存。",
  ], "整天围着家里转，好累。", "妈妈角色占了七成多，孩子一顶嘴我就慌；我想把“独处喘息”切出一小块，再把“身体与休息”留出来。", "先在圆盘上点住一块往外拉出看看，再切开或合并两块，在底部写一句你的发现。", "已了解，开始摆圆盘"),
  experiment: mkGuide("T-04", "guide_miniprogram_walkthrough", "看 95 秒动画示范：价值饼图与微瑕小事", "约 95 秒", [
    "从安全清单选一件不影响安全、基本照护和承诺的低后果小事。",
    "记下事前有多担心（0–10）和脑中担心的画面。",
    "做完或回想一次类似经历，填上事后感受与“实际发生”两行对照。",
  ], "担心不好，后来还行。", "客厅留了一点乱没收，本来担心家人抱怨（7/10）；实际吃完饭大家聊了会儿天，没人提这件事（2/10）。", "先选一件安全小事，填下“担心会发生”和“实际发生”，两行对照就够。", "已了解，开始记录"),
  up: mkGuide("T-03", "guide_miniprogram_walkthrough", "看 95 秒动画示范：自我关怀双步书写", "约 95 秒", [
    "先拉此刻情绪温度并点出身体的紧绷位置；到 8 分时自动切出 1 分钟着陆暂停。",
    "跟着 30 秒呼吸倒计时（吸 4 秒 / 呼 6 秒）先让胸口和肩膀松一点。",
    "写一句安慰好朋友的话，点“翻转给自己”带入三句温柔轻填空再保存。",
  ], "今天很焦虑，希望放松。", "胸口发紧到 8 分，先做完着陆和 30 秒呼吸降下来一点；换作好朋友我会说你已经撑了一天，现在也这样告诉自己。", "先照顾身体和呼吸，再把安慰朋友的话翻转给自己写下来。", "已了解，先降降温"),
  rule: mkGuide("SA-10", "scale_emotion_stress_explainers", "看 66 秒动画说明：把死规条松动成灵活指南", "约 66 秒", [
    "写下或点选一条死规条，认出高压绝对词。",
    "留住好初衷，补一条现实疲惫例外条款。",
    "日常小疏漏可切到失误三层拆解划掉多余定罪。",
  ], "我总是做不好。", "每天作业尽量盯完，今晚电量见底留一两道明早再看。", "先选一条日常非安全类死规条，补上疲惫例外余地。", "已了解，开始松动"),
  bedtime: mkGuide("T-03", "guide_miniprogram_walkthrough", "看 95 秒动画示范：睡前温和收尾与自我关怀", "约 95 秒", [
    "挑一件今晚反复回放的小事，放进明早抽屉。",
    "留住今天做稳的一件普通小事，不被一次失误一票否决。",
    "合上今天看一句晚安手账，可选做 30 秒慢呼气。",
  ], "今晚又没做好。", "晚上催作业拔高了声音，先放进明早抽屉；今天按时把晚饭端上桌也算做稳了一件小事。", "单手点选或写 1 短句，90 秒把今天温和合上。", "已了解，合上今天"),
};

const DEFAULT_PRACTICE_ENTRIES = [
  {
    id: "seed-1",
    dateLabel: "11 月 18 日",
    title: "衣服上留了一点小污渍",
    body: "担心：会被说邋遢。实际：没人提起。",
  },
  {
    id: "seed-2",
    dateLabel: "11 月 21 日",
    title: "跟孩子说了“刚才我急了”",
    body: "他“嗯”了一声，接着写作业。",
  },
];

const DEFAULT_RECURRING_QUOTE = {
  label: "记录里出现了 3 次",
  text: "我必须把每件事都安排好。",
};

const MISSING_STORAGE_SENTINEL = Symbol("missing_storage");

function hasWxStorage() {
  return typeof wx !== "undefined" && typeof wx.getStorageSync === "function";
}

function isCurrentUserSignedIn() {
  if (!hasWxStorage()) return false;
  try {
    return Boolean(isLoggedIn());
  } catch (error) {
    return false;
  }
}

function resolveCurrentUserId() {
  if (!hasWxStorage()) return "";
  try {
    if (!isLoggedIn()) return "";
    const user = getAuthUser();
    return String((user && user.id) || "").trim();
  } catch (error) {
    return "";
  }
}

function safeCaptureAuthSession() {
  if (!hasWxStorage()) return { userId: "", token: "" };
  try {
    return captureAuthSession();
  } catch (error) {
    return { userId: "", token: "" };
  }
}

function safeIsCurrentAuthSession(session) {
  if (!session) return false;
  if (!hasWxStorage()) return session.userId === "" && session.token === "";
  try {
    return Boolean(isCurrentAuthSession(session));
  } catch (error) {
    return false;
  }
}

function scopedStorageKey(baseKey) {
  if (isCurrentUserSignedIn()) {
    const userId = resolveCurrentUserId();
    return userId ? `${baseKey}:user:${userId}` : `${baseKey}:user:authenticated`;
  }
  return `${baseKey}:guest`;
}

function readStorage(key, fallback) {
  if (!hasWxStorage()) return fallback;
  try {
    const val = wx.getStorageSync(key);
    return val === "" || val === undefined || val === null ? fallback : val;
  } catch (error) {
    return fallback;
  }
}

function writeStorage(key, value) {
  if (typeof wx === "undefined" || typeof wx.setStorageSync !== "function") return;
  try {
    wx.setStorageSync(key, value);
  } catch (error) {
    // 忽略本机存储限额异常，保证界面流程不中断。
  }
}

function readScopedStorage(baseKey, fallback) {
  const scopedKey = scopedStorageKey(baseKey);
  const val = readStorage(scopedKey, MISSING_STORAGE_SENTINEL);
  if (val !== MISSING_STORAGE_SENTINEL) return val;
  // 仅游客态兼容回读历史无后缀键；已登录账号绝不回读其他账号或无后缀旧键，彻底阻断换号串号。
  if (!isCurrentUserSignedIn()) {
    return readStorage(baseKey, fallback);
  }
  return fallback;
}

function writeScopedStorage(baseKey, value) {
  writeStorage(scopedStorageKey(baseKey), value);
}

function formatMonthDay(date) {
  const d = date instanceof Date ? date : new Date();
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function formatTwoWeekRange(nowDate) {
  const end = nowDate instanceof Date ? nowDate : new Date();
  const start = new Date(end.getTime() - 13 * 24 * 60 * 60 * 1000);
  return `${formatMonthDay(start)} — ${formatMonthDay(end)}`;
}

function loadSelfCheckSelection() {
  const saved = readScopedStorage(STORAGE_KEYS.selfCheck, null);
  return Array.isArray(saved && saved.selectedIds) ? saved.selectedIds : [];
}

function saveSelfCheckSelection(selectedIds) {
  const list = Array.isArray(selectedIds) ? selectedIds : [];
  const firstTile = SELF_CHECK_TILES.find((item) => list.includes(item.id));
  const payload = {
    selectedIds: list,
    recommendedCardId: firstTile ? firstTile.cardId : "pp_inner_referee",
    updatedAt: new Date().toISOString(),
  };
  writeScopedStorage(STORAGE_KEYS.selfCheck, payload);
  return payload;
}

function loadLatestThought() {
  const saved = readScopedStorage(STORAGE_KEYS.latestThought, "");
  return typeof saved === "string" && saved.trim()
    ? saved.trim()
    : "你又没忍住吼他，你根本不是个合格的妈妈。";
}

function saveLatestThought(text) {
  const cleaned = String(text || "").trim();
  if (cleaned) writeScopedStorage(STORAGE_KEYS.latestThought, cleaned);
}

function loadPracticeLogs() {
  const saved = readScopedStorage(STORAGE_KEYS.practiceLogs, null);
  return Array.isArray(saved) && saved.length ? saved : DEFAULT_PRACTICE_ENTRIES;
}

function clampExpScore(v, fb = 0) {
  if (v === undefined || v === null || v === "") return fb;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : fb;
}

function syncExperimentFields(e = {}) {
  const expectedSeverity = clampExpScore(e.expectedSeverity !== undefined ? e.expectedSeverity : e.worryScore, 7);
  const expectedDistress = clampExpScore(e.expectedDistress, expectedSeverity);
  const afterRecorded = Boolean(e.afterRecorded !== undefined ? e.afterRecorded : e.afterWorrySet);
  const actualSeverity = afterRecorded ? clampExpScore(e.actualSeverity !== undefined ? e.actualSeverity : e.afterWorryScore, 0) : 0;
  const actualDistress = afterRecorded ? clampExpScore(e.actualDistress, actualSeverity) : 0;
  return { expectedSeverity, expectedDistress, actualSeverity, actualDistress, afterRecorded, worryScore: expectedSeverity, afterWorrySet: afterRecorded, afterWorryScore: actualSeverity };
}

function filterExperimentLogs(logs, limit = 3) {
  return (Array.isArray(logs) ? logs : []).filter((item) => item && item.kind === "experiment").slice(0, limit);
}

function formatExperimentLogBody(entry) {
  const s = syncExperimentFields(entry);
  return s.afterRecorded
    ? `后果 ${s.expectedSeverity} → 实际 ${s.actualSeverity} / 难受 ${s.expectedDistress} → 实际 ${s.actualDistress}：${entry.worryText || "未填"} / ${entry.actualText || "待补充"}`
    : `后果 ${s.expectedSeverity} / 难受 ${s.expectedDistress} → 实际待补：${entry.worryText || "未填"} / ${entry.actualText || "待补充"}`;
}

function updateExperimentLogActual(logs, id, changes) {
  return (Array.isArray(logs) ? logs : []).map((item) => {
    if (!item || item.kind !== "experiment" || item.id !== id) return item;
    const p = { ...(changes || {}) };
    if (p.worryScore !== undefined && p.expectedSeverity === undefined) p.expectedSeverity = p.worryScore;
    if (p.afterWorrySet !== undefined && p.afterRecorded === undefined) p.afterRecorded = Boolean(p.afterWorrySet);
    if (p.afterWorryScore !== undefined && p.actualSeverity === undefined) p.actualSeverity = p.afterWorryScore;
    const merged = { ...item, ...p, id: item.id, dateLabel: item.dateLabel, kind: "experiment" };
    const record = { ...merged, ...syncExperimentFields(merged) };
    record.body = formatExperimentLogBody(record);
    return record;
  });
}

function saveExperimentLogActual(id, changes) {
  const existing = readScopedStorage(STORAGE_KEYS.practiceLogs, []);
  const list = updateExperimentLogActual(existing, id, changes);
  const record = list.find((item) => item && item.kind === "experiment" && item.id === id);
  if (!record) return null;
  writeScopedStorage(STORAGE_KEYS.practiceLogs, list);
  return record;
}

function appendPracticeLog(entry) {
  const existing = readScopedStorage(STORAGE_KEYS.practiceLogs, null);
  const list = Array.isArray(existing) ? existing.slice(0, 19) : DEFAULT_PRACTICE_ENTRIES.slice();
  const record = {
    id: `pp-log-${Date.now()}`,
    dateLabel: formatMonthDay(new Date()),
    title: entry.title || "试了一个小的“不完美”",
    body: entry.body || "已经记下这一次尝试，晚些时候再看看实际发生了什么。",
    thought: entry.thought || "",
    volumeFrom: entry.volumeFrom,
    volumeTo: entry.volumeTo,
  };
  if (entry.kind === "experiment") {
    const scores = syncExperimentFields(entry);
    Object.assign(record, {
      kind: "experiment",
      experimentId: entry.experimentId,
      childStage: entry.childStage,
      isCustomExperiment: Boolean(entry.isCustomExperiment),
      ...scores,
      worryText: entry.worryText || "",
      actualText: entry.actualText || "",
    });
    record.body = formatExperimentLogBody(record);
  } else if (entry.kind) {
    record.kind = entry.kind;
  }
  const baseId = record.id;
  let suffix = 1;
  while (list.some((item) => item && item.id === record.id)) {
    record.id = `${baseId}-${suffix++}`;
  }
  list.unshift(record);
  writeScopedStorage(STORAGE_KEYS.practiceLogs, list);
  return record;
}

function resolveRecurringQuote() {
  const saved = readScopedStorage(STORAGE_KEYS.practiceLogs, null);
  if (Array.isArray(saved) && saved.length) {
    const thoughts = saved.map((item) => String(item && item.thought || "").trim()).filter(Boolean);
    if (thoughts.length) {
      return {
        label: `近期记录里记过 ${thoughts.length} 次`,
        text: thoughts[0],
      };
    }
  }
  return DEFAULT_RECURRING_QUOTE;
}

const clipStr = (v, n) => String(v || "").trim().slice(0, n);
const clampInt = (v, lo, hi, fb) => Math.max(lo, Math.min(hi, Math.round(Number(v ?? fb) || 0)));
const strList = (arr, n) => (Array.isArray(arr) ? arr.map((v) => String(v || "").trim()).filter(Boolean).slice(0, n) : []);
const makeId = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

function makeScopedList(key, norm, cloudPrefix, limit = 20, acceptStr = false) {
  const load = () => { const s = readScopedStorage(key, []); return Array.isArray(s) ? s.slice(0, limit) : []; };
  const save = (entry = {}) => {
    const item = norm(entry, "");
    if (!item) return load();
    const next = [item, ...load().filter((r) => r && r.id !== item.id)].slice(0, limit);
    writeScopedStorage(key, next);
    return next;
  };
  const replace = (raw) => {
    const seen = new Set(), items = [];
    (Array.isArray(raw) ? raw : []).forEach((r, idx) => {
      const item = ((r && typeof r === "object") || (acceptStr && typeof r === "string")) ? norm(r, `${cloudPrefix}-${idx}`) : null;
      if (item && !seen.has(item.id)) { seen.add(item.id); items.push(item); }
    });
    const sliced = items.slice(0, limit);
    writeScopedStorage(key, sliced);
    return sliced;
  };
  return { load, save, replace };
}

function loadPieSnapshots() {
  const saved = readScopedStorage(STORAGE_KEYS.pieSnapshots, []);
  return Array.isArray(saved) ? saved : [];
}
function savePieSnapshot(entry) {
  const list = loadPieSnapshots().slice(0, 19);
  const nowLabel = formatMonthDay(new Date());
  list.unshift({ id: `pie-${Date.now()}`, dateLabel: nowLabel, savedAt: nowLabel, modeLabel: entry.modeLabel || "现在的分配", summary: String(entry.summary || "").slice(0, 160), note: String(entry.note || "").slice(0, 140) });
  writeScopedStorage(STORAGE_KEYS.pieSnapshots, list);
  return list;
}
function replacePieSnapshots(rawList) {
  const items = (Array.isArray(rawList) ? rawList : [])
    .filter((i) => i && typeof i === "object" && String(i.summary || "").trim())
    .slice(0, 20)
    .map((i, idx) => ({ id: String(i.id || `pie-cloud-${idx}`), dateLabel: String(i.dateLabel || i.savedAt || i.saved_at || "近期"), savedAt: String(i.savedAt || i.saved_at || i.dateLabel || "近期"), modeLabel: String(i.modeLabel || i.mode_label || "现在的分配"), summary: clipStr(i.summary, 160), note: clipStr(i.note, 140) }));
  writeScopedStorage(STORAGE_KEYS.pieSnapshots, items);
  return items;
}

const savedDt = (o, fb) => String(o.savedAt || o.saved_at || (fb ? "近期" : formatMonthDay(new Date())));
const refereeStore = makeScopedList(STORAGE_KEYS.refereeRewrites, (i = {}, fb) => {
  const quote = clipStr(i.quote, 120), reply = clipStr(i.reply, 160);
  return quote || reply ? { id: String(i.id || fb || makeId("ref")), quote, volume: clampInt(i.volume, 0, 10, 4), reply, note: clipStr(i.note, 120), savedAt: savedDt(i, fb) } : null;
}, "ref-cloud");
const coolDownStore = makeScopedList(STORAGE_KEYS.coolDownNotes, (i = {}, fb) => {
  const self_notice = clipStr(i.self_notice, 140), self_kind = clipStr(i.self_kind, 160), note = clipStr(i.note, 120);
  if (!self_notice && !self_kind && !note) return null;
  return { id: String(i.id || fb || makeId("cool")), temp: clampInt(i.temp, 0, 10, 6), body_parts: Array.isArray(i.body_parts) ? i.body_parts.filter((p) => typeof p === "string").map((p) => p.trim()).filter(Boolean).slice(0, 8) : [], friend_text: clipStr(i.friend_text, 140), self_notice, self_common: clipStr(i.self_common, 140), self_kind, note, savedAt: savedDt(i, fb) };
}, "cool-cloud");
const ruleStore = makeScopedList(STORAGE_KEYS.ruleRewrites, (i = {}, fb) => {
  const id = String(i.id || fb || makeId("rule")), stage = String(i.stage || "all").trim() || "all", savedAt = savedDt(i, "");
  if (i.kind === "exception") { const ec = clipStr(i.exception_clause || i.exceptionClause, 140); return ec ? { id, kind: "exception", stage, scene: clipStr(i.scene, 32) || "作业", exception_clause: ec, savedAt } : null; }
  if (i.kind === "error") {
    const fact = clipStr(i.fact, 140), self_conviction = clipStr(i.self_conviction || i.selfConviction, 140), summary = clipStr(i.summary, 180);
    return fact || self_conviction || summary ? { id, kind: "error", stage, fact, loads: strList(i.loads, 8), self_conviction, stripped: Boolean(i.stripped), next_step: clipStr(i.next_step || i.nextStep, 120), child_accepted: clipStr(i.child_accepted || i.childAccepted, 120), summary, savedAt } : null;
  }
  const rigid_rule = clipStr(i.rigid_rule || i.rigidRule, 160), flexible_guide = clipStr(i.flexible_guide || i.flexibleGuide, 200);
  return rigid_rule || flexible_guide ? { id, kind: "guide", stage, rigid_rule, rigid_words: strList(i.rigid_words || i.rigidWords, 10), exception_clause: clipStr(i.exception_clause || i.exceptionClause, 140), flexible_guide, savedAt } : null;
}, "rule-cloud");
const bedtimeStore = makeScopedList(STORAGE_KEYS.bedtimeClosures, (i = {}, fb) => {
  const worry_text = clipStr(i.worry_text || i.worryText, 140), steady_thing = clipStr(i.steady_thing || i.steadyThing, 140);
  return worry_text || steady_thing ? { id: String(i.id || fb || makeId("bed")), stage: String(i.stage || "all").trim() || "all", worry_text, steady_thing, drawer_put: Boolean(i.drawer_put ?? i.drawerPut), drawer_time: clipStr(i.drawer_time || i.drawerTime, 32), morning_status: clipStr(i.morning_status || i.morningStatus, 32), closing_line: clipStr(i.closing_line || i.closingLine, 160), savedAt: savedDt(i, "") } : null;
}, "bed-cloud");
const pass = (k, p, c, n) => makeScopedList(k, (i, fb) => { const o = typeof i === "string" ? { note: i } : i; return o && typeof o === "object" && Object.keys(o).length ? { ...o, id: String(o.id || fb || makeId(p)), savedAt: savedDt(o, fb) } : null; }, c, n, true);
const prevS = pass(STORAGE_KEYS.preventionNotes, "prev", "prev-c", 30), repS = pass(STORAGE_KEYS.repairRecords, "rep", "rep-c", 20);

function loadTonightPhrases() { const s = readScopedStorage(STORAGE_KEYS.tonightPhrases, []); return Array.isArray(s) ? s : []; }
function saveTonightPhrase(phrase) {
  const clean = String(phrase || "").trim();
  if (!clean) return loadTonightPhrases();
  const next = [clean, ...loadTonightPhrases().filter((i) => i !== clean)].slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.tonightPhrases, next);
  return next;
}
function replaceTonightPhrases(rawList) {
  const seen = new Set(), next = [];
  (Array.isArray(rawList) ? rawList : []).forEach((i) => {
    const clean = typeof i === "string" ? i.trim() : String((i && (i.text || i.phrase)) || "").trim();
    if (clean && !seen.has(clean)) { seen.add(clean); next.push(clean); }
  });
  const sliced = next.slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.tonightPhrases, sliced);
  return sliced;
}

const customSwapStore = makeScopedList(STORAGE_KEYS.customSwapCards, (c = {}, fb) => {
  const scene = String(c.scene || "").trim(), raw_phrase = clipStr(c.raw_phrase, 80), better_phrase = clipStr(c.better_phrase, 120);
  if (!scene || !raw_phrase || !better_phrase) return null;
  return { id: String(c.id || fb || `custom-swap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`).trim(), scene, raw_phrase, better_phrase, isCustom: true, createdAt: String(c.createdAt || c.created_at || new Date().toISOString()) };
}, "custom-swap-cloud");
function removeCustomSwapCard(id) {
  const next = customSwapStore.load().filter((i) => i.id !== id);
  writeScopedStorage(STORAGE_KEYS.customSwapCards, next);
  return next;
}

function sanitizeCardIdList(rawList) {
  const seen = new Set(), out = [];
  (Array.isArray(rawList) ? rawList : []).forEach((i) => { const c = typeof i === "string" ? i.trim() : ""; if (c && c.length <= 120 && !seen.has(c)) { seen.add(c); out.push(c); } });
  return out.slice(0, 200);
}
function loadSavedKnowledgeCardIds() { return sanitizeCardIdList(readScopedStorage(STORAGE_KEYS.savedKnowledgeCardIds, [])); }
function toggleSavedKnowledgeCardId(cardId) {
  const clean = String(cardId || "").trim(), cur = loadSavedKnowledgeCardIds();
  if (!clean) return { ids: cur, saved: false };
  const exists = cur.includes(clean), next = exists ? cur.filter((id) => id !== clean) : [clean, ...cur].slice(0, 200);
  writeScopedStorage(STORAGE_KEYS.savedKnowledgeCardIds, next);
  return { ids: next, saved: !exists };
}
function replaceSavedKnowledgeCardIds(raw) { const next = sanitizeCardIdList(raw); writeScopedStorage(STORAGE_KEYS.savedKnowledgeCardIds, next); return next; }
function loadReadKnowledgeCardIds() { return sanitizeCardIdList(readScopedStorage(STORAGE_KEYS.readKnowledgeCardIds, [])); }
function markKnowledgeCardRead(cardId) {
  const clean = String(cardId || "").trim(), cur = loadReadKnowledgeCardIds();
  if (!clean || cur.includes(clean)) return cur;
  const next = [clean, ...cur].slice(0, 200);
  writeScopedStorage(STORAGE_KEYS.readKnowledgeCardIds, next);
  return next;
}
function replaceReadKnowledgeCardIds(raw) { const next = sanitizeCardIdList(raw); writeScopedStorage(STORAGE_KEYS.readKnowledgeCardIds, next); return next; }

const ANCHOR_ST = new Set(["worked", "adjusted", "not_triggered", ""]);
const nnInt = (v) => (typeof v !== "boolean" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
function mergeWorkshopMastery(a, b) {
  const out = {}, ob = (r) => (r && typeof r === "object" && !Array.isArray(r) ? r : {}), ca = ob(a), cb = ob(b);
  [...new Set([...Object.keys(ca), ...Object.keys(cb)])].slice(0, 20).forEach((k) => {
    const key = clipStr(k, 64), m = {};
    if (!key) return;
    [ob(ca[k]), ob(cb[k])].forEach((s) => Object.keys(s).forEach((mk) => {
      const v = s[mk];
      if (/^(?:l[1-3]|count|practice_count)$/.test(mk)) m[mk] = Math.max(nnInt(m[mk]), nnInt(v));
      else if (typeof v === "number" && Number.isFinite(v) && (v >= 0 || /delta|change|drop/.test(mk))) m[mk] = v;
      else if (typeof v === "string" && v.trim()) m[mk] = !m[mk] || (mk.startsWith("last_") && v.trim() > m[mk]) ? v.trim().slice(0, 64) : m[mk];
    }));
    if ("l1" in m || "l2" in m || "l3" in m) {
      m.l1 = nnInt(m.l1); m.l2 = nnInt(m.l2); m.l3 = nnInt(m.l3);
      m.count = Math.max(nnInt(m.count), m.l1 + m.l2 + m.l3);
    }
    if (Object.keys(m).length) out[key] = m;
  });
  return out;
}
const loadWorkshopMastery = () => mergeWorkshopMastery(readScopedStorage(STORAGE_KEYS.workshopMastery, {}), null);
const saveWorkshopMastery = (m) => { const n = mergeWorkshopMastery(loadWorkshopMastery(), m); writeScopedStorage(STORAGE_KEYS.workshopMastery, n); return n; };
const replaceWorkshopMastery = (r) => { const n = mergeWorkshopMastery(r, null); writeScopedStorage(STORAGE_KEYS.workshopMastery, n); return n; };
const anchorStore = makeScopedList(STORAGE_KEYS.ifThenAnchors, (i = {}, fb) => {
  const o = typeof i === "string" ? { action: i } : i, trigger = clipStr(o.trigger, 140), action = clipStr(o.action, 160), rs = String(o.review_status || "").trim();
  return trigger || action ? { id: String(o.id || fb || makeId("anc")), trigger, action, plan_b: clipStr(o.plan_b || o.planB, 140), cadence: clipStr(o.cadence, 40), review_status: ANCHOR_ST.has(rs) ? rs : "", source: clipStr(o.source, 40), role: clipStr(o.role, 32), day_label: clipStr(o.day_label || o.dayLabel, 32), savedAt: savedDt(o, fb) } : null;
}, "anc-c", 50, true);
const epStore = makeScopedList(STORAGE_KEYS.effectivePhrases, (i = {}, fb) => {
  const o = typeof i === "string" ? { text: i } : i, text = clipStr(o.text || o.better_phrase, 160);
  return text ? { id: String(o.id || fb || makeId("ep")), scene: clipStr(o.scene, 40) || "亲子沟通", text, raw_phrase: clipStr(o.raw_phrase || o.rawPhrase, 120), source: clipStr(o.source, 40), savedAt: savedDt(o, fb) } : null;
}, "ep-c", 50, true);

function distributeIntegerTotal(values, totalTarget, minEach = 1) {
  const count = values.length;
  if (!count) return [];
  if (count === 1) return [totalTarget];
  const safeValues = values.map((v) => (Number(v) > 0 ? Number(v) : 1));
  const sum = safeValues.reduce((acc, v) => acc + v, 0) || count;
  const exact = safeValues.map((v) => (v / sum) * totalTarget);
  const floors = exact.map((val) => Math.max(minEach, Math.floor(val)));
  let remaining = totalTarget - floors.reduce((acc, v) => acc + v, 0);

  if (remaining > 0) {
    const order = exact
      .map((val, idx) => ({ idx, frac: val - Math.floor(val) }))
      .sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < remaining; i += 1) {
      floors[order[i % order.length].idx] += 1;
    }
  } else if (remaining < 0) {
    const order = floors
      .map((val, idx) => ({ idx, val }))
      .sort((a, b) => b.val - a.val);
    let idx = 0;
    while (remaining < 0 && idx < order.length * 100) {
      const target = order[idx % order.length].idx;
      if (floors[target] > minEach) {
        floors[target] -= 1;
        remaining += 1;
      }
      idx += 1;
    }
  }
  return floors;
}

// 严格归一化为总和 = 100%（最大余数法 + 每块至少 1%，无权重截断上限）。
function normalizePieSlices(slices) {
  const source = Array.isArray(slices) && slices.length ? slices : PIE_INITIAL_NOW;
  const list = source.map((item, idx) => {
    const hasPct = Number(item.pct) > 0;
    const hasWeight = Number(item.weight) > 0;
    const basis = hasPct && (!hasWeight || Number(item.weight) === Number(item.pct))
      ? Number(item.pct)
      : (hasWeight ? Number(item.weight) : (hasPct ? Number(item.pct) : 1));
    return {
      ...item,
      _basis: Math.max(1, basis),
      color: item.color || PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length],
    };
  });
  const pcts = distributeIntegerTotal(list.map((item) => item._basis), 100, 1);

  return list.map((item, idx) => {
    const next = { ...item };
    delete next._basis;
    next.pct = pcts[idx];
    next.weight = pcts[idx];
    return next;
  });
}

// 拖动某块百分比滑块时，目标块保持目标百分比，其余扇区按原相对比例联动缩放，全盘总和严格 = 100%。
function updatePieSlicePercent(slices, targetId, targetPct) {
  const normalized = normalizePieSlices(slices);
  if (normalized.length <= 1) return normalized;
  const targetIdx = normalized.findIndex((item) => item.id === targetId);
  if (targetIdx < 0) return normalized;

  const otherCount = normalized.length - 1;
  const maxAllowed = Math.max(1, 100 - otherCount);
  const clampedTarget = Math.max(1, Math.min(maxAllowed, Math.round(Number(targetPct) || 1)));
  const remainingTotal = 100 - clampedTarget;

  const otherIndices = [];
  const otherBases = [];
  normalized.forEach((item, idx) => {
    if (idx !== targetIdx) {
      otherIndices.push(idx);
      otherBases.push(item.pct);
    }
  });
  const scaledOthers = distributeIntegerTotal(otherBases, remainingTotal, 1);

  const next = normalized.map((item) => ({ ...item }));
  next[targetIdx].pct = clampedTarget;
  next[targetIdx].weight = clampedTarget;
  otherIndices.forEach((origIdx, pos) => {
    next[origIdx].pct = scaledOthers[pos];
    next[origIdx].weight = scaledOthers[pos];
  });
  return next;
}

// 任选两块无缝合并为新一块并支持自定义命名：新块 pct 严格等于原两块占比之和，无权重截断，总和严格 = 100%。
function mergePieSlices(slices, idA, idB, customLabel = "") {
  const normalized = normalizePieSlices(Array.isArray(slices) ? slices : []);
  if (!idA || !idB || idA === idB || normalized.length < 2) {
    return { slices: normalized, mergedId: "" };
  }
  const idxA = normalized.findIndex((item) => item.id === idA);
  const idxB = normalized.findIndex((item) => item.id === idB);
  if (idxA < 0 || idxB < 0) {
    return { slices: normalized, mergedId: "" };
  }
  const firstIdx = Math.min(idxA, idxB);
  const sliceA = normalized[idxA];
  const sliceB = normalized[idxB];
  const mergedLabel = String(customLabel || "").trim() || `${sliceA.label}与${sliceB.label}`;
  const mergedId = `merged-${Date.now()}`;
  const combinedPct = sliceA.pct + sliceB.pct;
  const mergedSlice = {
    id: mergedId,
    label: mergedLabel,
    weight: combinedPct,
    pct: combinedPct,
    color: sliceA.color || PIE_SLICE_COLORS[firstIdx % PIE_SLICE_COLORS.length],
  };
  const next = [];
  normalized.forEach((item, index) => {
    if (index === firstIdx) {
      next.push(mergedSlice);
    } else if (item.id !== idA && item.id !== idB) {
      next.push({ ...item });
    }
  });
  return {
    slices: next,
    mergedId,
  };
}

// 客观复述当前分布（绝不设任何隐性健康阈值或标准比例）。
function describePieBalance(slices, pulledSliceId) {
  const normalized = normalizePieSlices(slices);
  const largest = normalized.slice().sort((a, b) => b.pct - a.pct)[0] || null;
  const otherCount = Math.max(0, normalized.length - 1);
  const pulled = normalized.find((item) => item.id === pulledSliceId) || null;
  const focus = pulled || largest;
  const restPct = focus ? Math.max(0, 100 - focus.pct) : 0;

  let pulledSummary = "点选或拖动任意一块，感受怎样的排布让你今天喘得过气。";
  if (pulled) {
    pulledSummary = otherCount > 0
      ? `当前「${pulled.label}」占 ${pulled.pct}%，其余 ${otherCount} 块共占 ${restPct}%；点选或拖动任意一块，感受怎样的排布让你今天喘得过气。`
      : `当前「${pulled.label}」占 ${pulled.pct}%；可以切开新一块，感受怎样的排布让你今天喘得过气。`;
  } else if (largest) {
    pulledSummary = otherCount > 0
      ? `当前「${largest.label}」占 ${largest.pct}%，其余 ${otherCount} 块共占 ${restPct}%；点选或拖动任意一块，感受怎样的排布让你今天喘得过气。`
      : `当前「${largest.label}」占 ${largest.pct}%；可以切开新一块，感受怎样的排布让你今天喘得过气。`;
  }

  const compactSummary = normalized.map((item) => `${item.label} ${item.pct}%`).join("、");
  return {
    normalized,
    dominantSlice: largest,
    imbalanceHint: "",
    pulledSummary,
    compactSummary,
  };
}

const PIE_MIN_SLICE_PCT = 5;
const TWO_PI = Math.PI * 2;
const PIE_START_ANGLE = -Math.PI / 2;

function normalizeAngleDiff(diff) {
  let d = ((diff + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
  if (d < -Math.PI) d += TWO_PI;
  return d;
}

// 计算相邻扇区之间的边界射线角度（从 -PI/2 顺时针排列）。
function computePieBoundaries(slices) {
  const normalized = normalizePieSlices(slices);
  const count = normalized.length;
  if (count < 2) return [];
  const boundaries = [];
  let angle = PIE_START_ANGLE;
  for (let i = 0; i < count; i += 1) {
    const startAngle = angle;
    const endAngle = startAngle + (normalized[i].pct / 100) * TWO_PI;
    boundaries.push({
      boundaryIndex: i,
      leftIndex: i,
      rightIndex: (i + 1) % count,
      leftStartAngle: startAngle,
      angle: endAngle,
    });
    angle = endAngle;
  }
  return boundaries;
}

// 命中检测：手指坐标 (x, y) 是否落在相邻两扇区边界线附近。
function hitTestPieBoundary(slices, x, y, center = 120, radius = 86, toleranceRad = 0.24) {
  const dx = Number(x) - center;
  const dy = Number(y) - center;
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist < 14 || dist > radius + 34) return null;
  const theta = Math.atan2(dy, dx);
  const boundaries = computePieBoundaries(slices);
  let best = null;
  let bestDiff = Infinity;
  boundaries.forEach((b) => {
    const diff = Math.abs(normalizeAngleDiff(theta - b.angle));
    if (diff <= toleranceRad && diff < bestDiff) {
      bestDiff = diff;
      best = b;
    }
  });
  return best;
}

// 拖动相邻两扇区边界线：仅调整 boundaryIndex 与 (boundaryIndex+1)%n 两项占比，
// 严格保持总和 = 100 守恒且每项不低于 minPct（默认 5%）。
function dragPieBoundary(slices, boundaryIndex, targetAngle, minPct = PIE_MIN_SLICE_PCT) {
  const normalized = normalizePieSlices(slices);
  const count = normalized.length;
  if (count < 2) return normalized;
  const leftIdx = ((Number(boundaryIndex) % count) + count) % count;
  const rightIdx = (leftIdx + 1) % count;
  const boundaries = computePieBoundaries(normalized);
  const boundary = boundaries[leftIdx];
  const pairPct = normalized[leftIdx].pct + normalized[rightIdx].pct;
  const effectiveMin = Math.max(1, Math.min(Math.round(Number(minPct) || PIE_MIN_SLICE_PCT), Math.floor(pairPct / 2)));
  const maxLeft = pairPct - effectiveMin;

  const deltaRad = (((Number(targetAngle) - boundary.leftStartAngle) % TWO_PI) + TWO_PI) % TWO_PI;
  const rawLeftPct = (deltaRad / TWO_PI) * 100;
  let clampedLeft;
  if (rawLeftPct > pairPct) {
    // 越过上界或下界时就近钳位，避免跨界跳变到另一侧极限。
    const distToRight = rawLeftPct - pairPct;
    const distToLeft = 100 - rawLeftPct;
    clampedLeft = distToRight <= distToLeft ? maxLeft : effectiveMin;
  } else {
    clampedLeft = Math.max(effectiveMin, Math.min(maxLeft, Math.round(rawLeftPct)));
  }

  const next = normalized.map((item) => ({ ...item }));
  next[leftIdx].pct = clampedLeft;
  next[leftIdx].weight = clampedLeft;
  next[rightIdx].pct = pairPct - clampedLeft;
  next[rightIdx].weight = pairPct - clampedLeft;
  return next;
}

function slicesToWeightMap(slices) {
  const map = {};
  const list = Array.isArray(slices) && slices.length ? normalizePieSlices(slices) : [];
  list.forEach((item) => {
    const key = String(item.label || item.id || "").trim();
    if (key) map[key] = Math.max(0, Math.min(100, Math.round(Number(item.pct) || 0)));
  });
  return map;
}

const CLOUD_LIST_KEYS = [
  ["pie_snapshots", "pieSnapshots", 20, 0], ["custom_swaps", "customSwaps", 20, 1, "includeEmptyCustomSwaps"],
  ["tonight_phrases", "tonightPhrases", 30, 1, "includeEmptyTonightPhrases"], ["referee_rewrites", "refereeRewrites", 20, 0],
  ["cool_down_notes", "coolDownNotes", 20, 0], ["rule_rewrites", "ruleRewrites", 20, 0], ["bedtime_closures", "bedtimeClosures", 20, 0],
  ["if_then_anchors", "ifThenAnchors", 50, 1], ["effective_phrases", "effectivePhrases", 50, 1],
  ["prevention_notes", "preventionNotes", 30, 0], ["self_check_history", "selfCheckHistory", 30, 0], ["custom_scenes", "customScenes", 12, 1],
];

function mergeIdList(a = [], b = [], lim = 20) {
  const seen = new Set(), out = [];
  [...(Array.isArray(b) ? b : []), ...(Array.isArray(a) ? a : [])].forEach((it) => {
    const k = it && typeof it === "object" && it.id ? `id:${it.id}` : (typeof it === "string" ? `s:${it.trim()}` : `j:${JSON.stringify(it)}`);
    if (!seen.has(k)) { seen.add(k); out.push(it); }
  });
  return out.slice(0, lim);
}

function buildCloudStatePayload(snapshot = {}) {
  const base = snapshot.baseCloudState && typeof snapshot.baseCloudState === "object" ? snapshot.baseCloudState : (loadCloudSyncMeta().state || null);
  const judgeScales = {};
  const setScale = (k, v) => { if (v !== undefined && v !== null) judgeScales[k] = clampInt(v, 0, 10, 0); };
  setScale("volume", snapshot.refereeVolume);
  setScale("worry_before", snapshot.expectedSeverity ?? snapshot.worryScore);
  setScale("expected_distress", snapshot.expectedDistress);
  const afterRecorded = Boolean(snapshot.afterRecorded !== undefined ? snapshot.afterRecorded : snapshot.afterWorrySet);
  if (afterRecorded) { setScale("worry_after", snapshot.actualSeverity ?? snapshot.afterWorryScore); setScale("actual_distress", snapshot.actualDistress); }
  setScale("cooling_temp", snapshot.coolingTemp);
  const grid = {}, selectedIds = Array.isArray(snapshot.selfCheckIds) ? snapshot.selfCheckIds : loadSelfCheckSelection();
  SELF_CHECK_TILES.forEach((t, i) => { grid[String(i + 1)] = selectedIds.includes(t.id); });
  const payload = {
    value_weights: slicesToWeightMap(snapshot.slices),
    judge_scales: judgeScales,
    imperfection_list: Array.isArray(snapshot.imperfectionList) ? snapshot.imperfectionList.slice(0, 20) : [],
    repair_records: mergeIdList(base && base.repair_records, snapshot.repairRecords || snapshot.repair_records, 20),
    self_check_grid: grid,
  };
  const desired = snapshot.desiredValueWeights && typeof snapshot.desiredValueWeights === "object"
    ? snapshot.desiredValueWeights
    : (snapshot.easeEdited && Array.isArray(snapshot.desiredSlices) ? slicesToWeightMap(snapshot.desiredSlices) : null);
  if (desired && Object.keys(desired).length) payload.desired_value_weights = desired;
  else if (base && base.desired_value_weights && Object.keys(base.desired_value_weights).length) payload.desired_value_weights = base.desired_value_weights;
  const copyList = (key, val, lim = 20, allowEmpty = false) => {
    const arr = Array.isArray(val) ? val.slice(0, lim) : null;
    if (key === "prevention_notes") { const m = mergeIdList(base && base[key], arr, lim); if (m.length) payload[key] = m; return; }
    if (arr && (arr.length || allowEmpty)) payload[key] = arr;
    else if (base && Array.isArray(base[key]) && base[key].length) payload[key] = base[key].slice(0, lim);
  };
  CLOUD_LIST_KEYS.forEach(([k, c, l, _u, e]) => copyList(k, snapshot[c] || snapshot[k], l, Boolean(e && snapshot[e])));
  const wm = mergeWorkshopMastery(base && base.workshop_mastery, snapshot.workshopMastery || snapshot.workshop_mastery);
  if (Object.keys(wm).length) payload.workshop_mastery = wm;
  const setCardIds = (k, v, ae) => { const a = Array.isArray(v) ? sanitizeCardIdList(v) : null; if (a && (a.length || ae)) payload[k] = a; else if (base && Array.isArray(base[k]) && base[k].length) payload[k] = sanitizeCardIdList(base[k]); };
  setCardIds("saved_knowledge_card_ids", snapshot.savedKnowledgeCardIds, snapshot.includeEmptySavedCards);
  setCardIds("read_knowledge_card_ids", snapshot.readKnowledgeCardIds, false);
  if (base && base.weekly_plan_anchors && typeof base.weekly_plan_anchors === "object") payload.weekly_plan_anchors = base.weekly_plan_anchors;
  return payload;
}

function mergeCloudAndLocalState(cloudState = {}, localState = {}, overrideKeys = []) {
  const cloud = cloudState && typeof cloudState === "object" ? cloudState : {};
  const local = localState && typeof localState === "object" ? localState : {};
  const overrides = new Set(Array.isArray(overrideKeys) ? overrideKeys : []);
  const hasLocalW = local.value_weights && Object.keys(local.value_weights).length > 0;
  const merged = {
    value_weights: hasLocalW ? local.value_weights : (cloud.value_weights || {}),
    judge_scales: { ...(cloud.judge_scales || {}), ...(local.judge_scales || {}) },
    imperfection_list: mergeIdList(cloud.imperfection_list, local.imperfection_list, 20),
    repair_records: mergeIdList(cloud.repair_records, local.repair_records, 20),
    self_check_grid: { ...(cloud.self_check_grid || {}), ...(local.self_check_grid || {}) },
  };
  const hasLocalD = local.desired_value_weights && Object.keys(local.desired_value_weights).length > 0;
  if (hasLocalD || (cloud.desired_value_weights && Object.keys(cloud.desired_value_weights).length > 0)) merged.desired_value_weights = hasLocalD ? local.desired_value_weights : cloud.desired_value_weights;
  CLOUD_LIST_KEYS.forEach(([k, _c, lim, undef]) => {
    const present = undef ? (local[k] !== undefined || cloud[k] !== undefined) : (local[k] || cloud[k]);
    if (present) merged[k] = overrides.has(k) ? (Array.isArray(local[k]) ? local[k] : []) : mergeIdList(cloud[k], local[k], lim);
  });
  if (local.workshop_mastery !== undefined || cloud.workshop_mastery !== undefined) {
    merged.workshop_mastery = mergeWorkshopMastery(cloud.workshop_mastery, local.workshop_mastery);
  }
  if (local.saved_knowledge_card_ids !== undefined || cloud.saved_knowledge_card_ids !== undefined) {
    merged.saved_knowledge_card_ids = overrides.has("saved_knowledge_card_ids") ? sanitizeCardIdList(local.saved_knowledge_card_ids) : sanitizeCardIdList([...(local.saved_knowledge_card_ids || []), ...(cloud.saved_knowledge_card_ids || [])]);
  }
  if (local.read_knowledge_card_ids !== undefined || cloud.read_knowledge_card_ids !== undefined) {
    merged.read_knowledge_card_ids = sanitizeCardIdList([...(local.read_knowledge_card_ids || []), ...(cloud.read_knowledge_card_ids || [])]);
  }
  if (local.weekly_plan_anchors !== undefined || cloud.weekly_plan_anchors !== undefined) merged.weekly_plan_anchors = local.weekly_plan_anchors !== undefined ? local.weekly_plan_anchors : cloud.weekly_plan_anchors;
  return merged;
}

function loadCloudSyncMeta() {
  return {
    version: Math.max(0, Number(readScopedStorage(STORAGE_KEYS.cloudVersion, 0)) || 0),
    dirty: Boolean(readScopedStorage(STORAGE_KEYS.cloudDirty, false)),
    state: readScopedStorage(STORAGE_KEYS.cloudState, null),
  };
}

function saveCloudSyncMeta(version, state, dirty) {
  writeScopedStorage(STORAGE_KEYS.cloudVersion, Math.max(0, Number(version) || 0));
  if (state && typeof state === "object") writeScopedStorage(STORAGE_KEYS.cloudState, state);
  writeScopedStorage(STORAGE_KEYS.cloudDirty, Boolean(dirty));
}

async function pullPerfectionismCloudState(api) {
  if (!api || typeof api.getPerfectionismState !== "function") return null;
  const session = safeCaptureAuthSession();
  const meta = loadCloudSyncMeta();
  const remote = await api.getPerfectionismState();
  if (!safeIsCurrentAuthSession(session)) return null;
  const remoteVersion = Math.max(0, Number(remote && remote.version) || 0);
  const remoteState = (remote && remote.state && typeof remote.state === "object") ? remote.state : {};
  if (meta.dirty && meta.state) {
    const merged = mergeCloudAndLocalState(remoteState, meta.state);
    saveCloudSyncMeta(remoteVersion, merged, true);
    const pushed = await pushPerfectionismCloudState(api, merged).catch(() => null);
    if (!safeIsCurrentAuthSession(session)) return null;
    return pushed || { state: merged, version: remoteVersion, synced: false };
  }
  saveCloudSyncMeta(remoteVersion, remoteState, false);
  return { state: remoteState, version: remoteVersion, synced: true };
}

async function pushPerfectionismCloudState(api, nextState, options = {}) {
  const session = safeCaptureAuthSession();
  const meta = loadCloudSyncMeta();
  const overrideKeys = Array.isArray(options && options.overrideKeys) ? options.overrideKeys : [];
  saveCloudSyncMeta(meta.version, nextState, true);
  if (!api || typeof api.savePerfectionismState !== "function") {
    return { state: nextState, version: meta.version, synced: false };
  }
  try {
    const saved = await api.savePerfectionismState(nextState, meta.version);
    if (!safeIsCurrentAuthSession(session)) {
      return { state: nextState, version: meta.version, synced: false, sessionChanged: true };
    }
    const nextVersion = Math.max(0, Number(saved && saved.version) || (meta.version + 1));
    const savedState = (saved && saved.state) || nextState;
    saveCloudSyncMeta(nextVersion, savedState, false);
    return { state: savedState, version: nextVersion, synced: true };
  } catch (error) {
    if (!safeIsCurrentAuthSession(session)) {
      return { state: nextState, version: meta.version, synced: false, sessionChanged: true };
    }
    const isConflict = Boolean(error && (error.code === "version_conflict" || error.status === 409 || error.statusCode === 409));
    if (!isConflict) {
      return { state: nextState, version: meta.version, synced: false, error };
    }
    let latest = error && error.details && error.details.state ? error.details : null;
    if (!latest && typeof api.getPerfectionismState === "function") {
      latest = await api.getPerfectionismState().catch(() => null);
      if (!safeIsCurrentAuthSession(session)) {
        return { state: nextState, version: meta.version, synced: false, sessionChanged: true };
      }
    }
    if (!latest) return { state: nextState, version: meta.version, synced: false, error };
    const latestVersion = Math.max(0, Number(latest.version) || 0);
    const merged = mergeCloudAndLocalState(latest.state || {}, nextState, overrideKeys);
    try {
      const retried = await api.savePerfectionismState(merged, latestVersion);
      if (!safeIsCurrentAuthSession(session)) {
        return { state: nextState, version: meta.version, synced: false, sessionChanged: true };
      }
      const finalVersion = Math.max(0, Number(retried && retried.version) || (latestVersion + 1));
      const finalState = (retried && retried.state) || merged;
      saveCloudSyncMeta(finalVersion, finalState, false);
      return { state: finalState, version: finalVersion, synced: true, merged: true };
    } catch (retryError) {
      if (!safeIsCurrentAuthSession(session)) {
        return { state: nextState, version: meta.version, synced: false, sessionChanged: true };
      }
      saveCloudSyncMeta(latestVersion, merged, true);
      return { state: merged, version: latestVersion, synced: false, error: retryError };
    }
  }
}

async function patchPerfectionismCloudFields(api, partialFields = {}, overrideKeys = []) {
  const meta = loadCloudSyncMeta();
  const base = meta.state && typeof meta.state === "object"
    ? meta.state
    : { value_weights: {}, judge_scales: {}, imperfection_list: [], repair_records: [], self_check_grid: {} };
  const nextState = {
    value_weights: base.value_weights || {},
    judge_scales: base.judge_scales || {},
    imperfection_list: Array.isArray(base.imperfection_list) ? base.imperfection_list : [],
    repair_records: Array.isArray(base.repair_records) ? base.repair_records : [],
    self_check_grid: base.self_check_grid || {},
    ...base,
    ...partialFields,
  };
  return pushPerfectionismCloudState(api, nextState, { overrideKeys });
}

module.exports = {
  scopedStorageKey, PENDING_CLINICAL_BANNER_TEXT, PENDING_CLINICAL_CARD_IDS, SELF_CHECK_GRID_META, SELF_CHECK_TILES,
  CHILD_STAGE_OPTIONS, CHILD_STAGE_PROFILES, getChildStageProfile, loadChildStage, saveChildStage,
  getMiniProgramEnvVersion, canShowPendingClinicalContent, isPendingClinicalCard, FEATURED_CARDS_FALLBACK,
  MICRO_EXPERIMENT_OPTIONS, SAFE_EXPERIMENT_OPTIONS, CUSTOM_SAFE_EXPERIMENT_ID, PIE_PRESET_ROLES, PIE_SLICE_COLORS,
  PIE_INITIAL_NOW, PIE_INITIAL_EASE, PIE_MIN_SLICE_PCT, BODY_TENSION_OPTIONS, GROUNDING_STEPS, WORKSHOP_GUIDES,
  DEFAULT_PRACTICE_ENTRIES, normalizePieSlices, updatePieSlicePercent, mergePieSlices, computePieBoundaries,
  hitTestPieBoundary, dragPieBoundary, describePieBalance, buildCloudStatePayload, mergeCloudAndLocalState,
  loadCloudSyncMeta, pullPerfectionismCloudState, pushPerfectionismCloudState, patchPerfectionismCloudFields,
  formatMonthDay, formatTwoWeekRange, loadSelfCheckSelection, saveSelfCheckSelection, loadLatestThought,
  saveLatestThought, loadPracticeLogs, appendPracticeLog, filterExperimentLogs, updateExperimentLogActual,
  saveExperimentLogActual, resolveRecurringQuote, loadPieSnapshots, savePieSnapshot, replacePieSnapshots,
  loadRefereeRewrites: refereeStore.load, saveRefereeRewrite: refereeStore.save, replaceRefereeRewrites: refereeStore.replace,
  loadCoolDownNotes: coolDownStore.load, saveCoolDownNote: coolDownStore.save, replaceCoolDownNotes: coolDownStore.replace,
  loadRuleRewrites: ruleStore.load, saveRuleRewrite: ruleStore.save, replaceRuleRewrites: ruleStore.replace,
  loadBedtimeClosures: bedtimeStore.load, saveBedtimeClosure: bedtimeStore.save, replaceBedtimeClosures: bedtimeStore.replace,
  loadTonightPhrases, saveTonightPhrase, replaceTonightPhrases,
  loadCustomSwapCards: customSwapStore.load, saveCustomSwapCard: customSwapStore.save, replaceCustomSwapCards: customSwapStore.replace, removeCustomSwapCard,
  loadSavedKnowledgeCardIds, toggleSavedKnowledgeCardId, replaceSavedKnowledgeCardIds,
  loadReadKnowledgeCardIds, markKnowledgeCardRead, replaceReadKnowledgeCardIds,
  STORAGE_KEYS, mergeWorkshopMastery, loadWorkshopMastery, saveWorkshopMastery, replaceWorkshopMastery,
  loadIfThenAnchors: anchorStore.load, saveIfThenAnchor: anchorStore.save, replaceIfThenAnchors: anchorStore.replace,
  loadEffectivePhrases: epStore.load, saveEffectivePhrase: epStore.save, replaceEffectivePhrases: epStore.replace,
  loadPreventionNotes: prevS.load, savePreventionNote: prevS.save, replacePreventionNotes: prevS.replace,
  loadRepairRecords: repS.load, saveRepairRecord: repS.save, replaceRepairRecords: repS.replace,
};
