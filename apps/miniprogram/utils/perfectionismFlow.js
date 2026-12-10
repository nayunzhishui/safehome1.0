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
  tonightPhrases: "safehome:tonightPhrases",
  customSwapCards: "safehome:customSwapCards",
  savedKnowledgeCardIds: "safehome:savedKnowledgeCardIds",
  readKnowledgeCardIds: "safehome:readKnowledgeCardIds",
  childStage: "safehome:perfectionismChildStage",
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
  {
    id: "pp_cell_01_outcome_self_worth",
    row: 1,
    col: 1,
    title: "小岔子就怀疑自己",
    shortTitle: "小岔子就怀疑自己",
    label: "小岔子就怀疑自己",
    prompt: "孩子作业错几道、辅食没按表吃，心里转眼冒出“我这个家长又搞砸了”。",
    normalizedNote: "把“这次小事没按计划走”和“我不是好父母”绑在一起，是很多用心家长最容易消耗的起点。",
    mappedCardIds: ["pp_grid_checkin", "pp_error_three_layers"],
    cardId: "pp_grid_checkin",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_02_public_crying_shame",
    row: 1,
    col: 2,
    title: "公开场合怕被评判",
    shortTitle: "公开场合怕被评判",
    label: "公开场合怕被评判",
    prompt: "孩子在商场哭闹或在家长群出小状况，第一反应是脸上发烫、担心别人觉得我没教好。",
    normalizedNote: "社会对“完美父母”的隐性期待，会让人在公共场合把孩子情绪瞬间转化成自己的羞耻警报。",
    mappedCardIds: ["pp_six_part_slice", "pp_error_three_layers"],
    cardId: "pp_six_part_slice",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_03_bedtime_self_replay",
    row: 1,
    col: 3,
    title: "睡前反复回放失误",
    shortTitle: "睡前反复回放失误",
    label: "睡前反复回放失误",
    prompt: "哪怕今天九件事都顺，只因晚上吼了一句，躺下反复回放把前九件全划掉。",
    normalizedNote: "大脑在疲惫时容易给唯一一次失误打上聚光灯，同时把一整天的稳定付出静音。",
    mappedCardIds: ["pp_inner_referee", "pp_conflict_repair_3step"],
    cardId: "pp_inner_referee",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_04_homework_micro_correct",
    row: 2,
    col: 1,
    title: "忍不住处处纠偏接管",
    shortTitle: "忍不住处处纠偏接管",
    label: "忍不住处处纠偏接管",
    prompt: "看到孩子涂改作业、练琴错拍或做事慢，手忍不住伸过去改对或替他重做。",
    normalizedNote: "看到不工整就想帮他修好，常是高压下想替孩子免于受挫的保护反射，而非恶意控制。",
    mappedCardIds: ["pp_safe_micro_experiment", "pp_rule_to_guide"],
    cardId: "pp_safe_micro_experiment",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_05_rigid_must_list",
    row: 2,
    col: 2,
    title: "立满“必须”清单",
    shortTitle: "立满“必须”清单",
    label: "立满“必须”清单",
    prompt: "营养、作息、陪伴、情绪每项都立满“必须达标”，破例一次就像全盘失守。",
    normalizedNote: "没有例外条款的死规条，在精力满格时像动力，在疲惫那晚就会变成压垮自己的石头。",
    mappedCardIds: ["pp_rule_to_guide", "pp_safe_micro_experiment"],
    cardId: "pp_rule_to_guide",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_06_single_value_basket",
    row: 2,
    col: 3,
    title: "价值全押在娃表现上",
    shortTitle: "价值全押在娃表现上",
    label: "价值全押在娃表现上",
    prompt: "孩子状态好我才敢松口气，孩子一卡壳我就整天焦虑、完全没法安心休息。",
    normalizedNote: "在乎孩子没有错，但把全部自我价值放进同一个篮子，会让孩子的一点起伏都变成自己的地震。",
    mappedCardIds: ["pp_value_basket", "pp_grid_checkin"],
    cardId: "pp_value_basket",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_07_work_parenting_squeeze",
    row: 3,
    col: 1,
    title: "职场育儿都要满分",
    shortTitle: "职场育儿都要满分",
    label: "职场育儿都要满分",
    prompt: "白天工作不敢松懈，晚上回家还要全程高质量陪伴，累到透支也不敢喊停。",
    normalizedNote: "职场和家庭两头都按满分标准拉满，并不是个人毅力不够，而是现实精力客观有限。",
    mappedCardIds: ["pp_value_basket", "pp_rule_to_guide"],
    cardId: "pp_value_basket",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_08_suppress_then_explode",
    row: 3,
    col: 2,
    title: "一直忍到爆发又内疚",
    shortTitle: "一直忍到爆发又内疚",
    label: "一直忍到爆发又内疚",
    prompt: "明明很委屈很累却逼自己必须温柔，憋到顶不住吼完又在自责和更严厉间摇摆。",
    normalizedNote: "靠硬忍维持“完美温柔”往往会蓄满火药；真正护住亲子关系的是提前降压和事后修复。",
    mappedCardIds: ["pp_six_part_slice", "pp_conflict_repair_3step"],
    cardId: "pp_six_part_slice",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
  {
    id: "pp_cell_09_family_handoff_fear",
    row: 3,
    col: 3,
    title: "标准不同不敢放手",
    shortTitle: "标准不同不敢放手",
    label: "标准不同不敢放手",
    prompt: "觉得伴侣或长辈带得不够细致、怕出岔子，最后把事全揽在自己手里又累又孤单。",
    normalizedNote: "分工温差常夹着真实照护压力与社会期待，不必把全家的担子都归因成自己心态不够好。",
    mappedCardIds: ["pp_safe_micro_experiment", "pp_value_basket"],
    cardId: "pp_safe_micro_experiment",
    reviewStatus: "pending_clinical_review",
    enabledForProduction: false,
  },
];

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

const CHILD_STAGE_PROFILES = {
  all: {
    id: "all",
    shortLabel: "通用",
    label: "通用养育",
    ageRange: "全年龄段",
    audienceNote: "面向高教育投入、高责任感家长：想把孩子照顾好是珍贵的用心，不必把“是不是好父母”押在每一次情绪波动或小岔子上。",
    triggerScene: "孩子突然哭闹、拖延或出现状态起伏时，心里转眼冒出“都是我没带好”，紧接着把所有小事都算成自己的失职。",
    refereeThought: "刚才又没稳住语气，我怎么连这点小事都处理不好，真不是个合格的父母。",
    gentleReframe: "刚才那一刻我确实累了、绷紧了，这只说明我此刻需要缓一口气，不抹掉我这一整天的用心照顾。",
    friendComfort: "你今天已经连轴转了一整天，刚才急了一下很正常，缓过来再跟孩子补一句也完全来得及。",
    selfCheckFocusNote: "覆盖全年龄段养育日常：不需要一次全改，先圈出最近最让你心里一紧的 1–2 个瞬间。",
    microExperiments: [
      { id: "all_stain", label: "衣服上留一点小污渍，今晚不反复擦", worry: "担心：会被觉得邋遢、没把家里打理周全。" },
      { id: "all_dish", label: "今晚晚饭少做一个菜，给自己省二十分钟", worry: "担心：家人会觉得我今天敷衍、没照顾周到。" },
      { id: "all_repair", label: "跟孩子说一句“刚才我有点急了，现在慢慢来”", worry: "担心：承认自己急了会让孩子觉得我没威信。" },
    ],
    safeExperiments: [
      { id: "all_wechat", label: "给朋友的日常问候只检查一遍就发，不反复重读", worry: "担心：漏了一个字，别人觉得我粗心不靠谱。" },
      { id: "all_livingroom", label: "沙发靠垫不必摆齐，今晚保留随手放的样子", worry: "担心：看着乱，像把整个生活都搞砸了。" },
      { id: "all_meal", label: "今晚照常准备饭菜，只省去装饰摆盘", worry: "担心：家人觉得我今天不够用心。" },
      { id: "all_repair", label: "跟孩子温和说一句“刚才我急了，我们重来一次”", worry: "担心：主动放软语气会让孩子不再听我的。" },
      { id: "all_note", label: "自己的日常便笺有一处涂改，不重新誊写", worry: "担心：便笺不整齐，显得自己做事不认真。" },
      { id: "all_photo", label: "给自己留一张日常照片，不反复挑选角度", worry: "担心：照片不够好看，这个瞬间就没记好。" },
    ],
  },
  preschool: {
    id: "preschool",
    shortLabel: "学龄前",
    label: "学龄前 0–6 岁",
    ageRange: "0–6 岁",
    audienceNote: "学龄前重在安全感与生活节律，绘本共读、精细作息与同龄对比，最容易让高投入家长连喘口气都觉得内疚。",
    triggerScene: "绘本共读时孩子坐不住、辅食没按食谱吃、或入睡比计划表晚了半小时，想到别人家孩子习惯规律，心里转眼涌起“是不是耽误了启蒙黄金期”。",
    refereeThought: "绘本没读完、睡觉又晚了半小时，别家娃生活习惯都养得那么好，我是不是把黄金期耽误了？",
    gentleReframe: "0–6 岁孩子的节律本就是波浪式成长，少读两页绘本或晚睡二十分钟，不会抹掉他每天感受到的安稳陪伴。",
    friendComfort: "带着这么小的孩子整天都在消耗体力，今天能把吃喝拉撒安稳接住，你已经做得足够用心了。",
    selfCheckFocusNote: "学龄前常见消耗点：精细作息表破例、绘本/习惯养成对比焦虑，以及公共场合孩子哭闹带来的他人目光。",
    microExperiments: [
      { id: "pre_toy", label: "睡前玩具只一起收进大筐，不按颜色大小分类", worry: "担心：不按规矩归类，孩子以后会养成邋遢习惯。" },
      { id: "pre_book", label: "今晚绘本只读孩子翻到的两页，不强求读完整本", worry: "担心：没从头读完，今天的亲子阅读启蒙就白费了。" },
      { id: "pre_outfit", label: "明天出门让孩子穿自己挑的混搭衣服，不反复劝换", worry: "担心：出门遇到熟人，别人觉得我连穿衣都没打理好。" },
    ],
    safeExperiments: [
      { id: "pre_toy", label: "玩具收到筐里即可，不再按颜色排列", worry: "担心：玩具没有分类，说明我没把生活秩序带好。" },
      { id: "pre_book", label: "绘本共读跳过孩子没兴趣的几页，顺着聊五分钟就收尾", worry: "担心：没有按计划读满二十分钟，耽误了语言发展。" },
      { id: "pre_meal", label: "照常准备孩子的饭菜，只不做卡通造型摆盘", worry: "担心：没做精致造型，显得我不够用心。" },
      { id: "pre_handoff", label: "一起讲故事时，让伴侣用自己的声音演一个角色", worry: "担心：讲法和我不同，故事就不够生动。" },
      { id: "pre_drawing", label: "亲子涂鸦画出线时，不擦掉重画", worry: "担心：画面不整齐，今天的活动就没做好。" },
      { id: "pre_singing", label: "一起唱熟悉的儿歌时，唱错一句也继续唱", worry: "担心：唱得不准确，孩子会觉得我做得不好。" },
    ],
  },
  primary: {
    id: "primary",
    shortLabel: "小学",
    label: "小学阶段",
    ageRange: "小学",
    audienceNote: "小学阶段作业订正、书写工整和时间管理天天摆在眼前，高责任感家长最容易把“每道题都改对”扛成自己的考卷。",
    triggerScene: "晚饭后陪写算术题，本子摊开半天只写了三行、讲过几遍的错题又写歪，手忍不住伸过去替他擦掉重写，语气越催越紧。",
    refereeThought: "这么简单的题讲了三遍还错、字也写不工整，我要是不盯紧，以后学习习惯彻底垮了怎么办？",
    gentleReframe: "作业是孩子练手和试错的过程，而不是我的家长考核表。今晚先守住关系不僵，比把每个字擦到完美更重要。",
    friendComfort: "下班回家还要接着盯作业，谁到晚上九点都会心焦。刚才忍不住拔高声音，是因为你太累也太怕他掉队了。",
    selfCheckFocusNote: "小学阶段常见消耗点：作业订正拉锯、忍不住伸手替孩子纠偏，以及对作息时间表的满分执念。",
    microExperiments: [
      { id: "pri_handwriting", label: "普通家庭作业容许两个字不够工整，不擦掉让孩子重写", worry: "担心：今天放过两个丑字，以后书写习惯就彻底散了。" },
      { id: "pri_pause", label: "看到作业涂改或走神时，先退后半步默数五秒再开口", worry: "担心：不当下提醒纠正，今晚作业要磨蹭到十一点。" },
      { id: "pri_bag", label: "只提醒一次核对非必需文具，允许孩子自己整理书包顺序", worry: "担心：我不亲自二次清点，明天漏带东西老师会怪家长。" },
    ],
    safeExperiments: [
      { id: "pri_handwriting", label: "日常练习本里留下两处不够工整的字，不要求擦掉重写", worry: "担心：老师看到字迹不够漂亮，觉得家长在家没管严。" },
      { id: "pri_group", label: "在家长群分享一句日常趣事，只看一遍就发", worry: "担心：措辞不够漂亮，显得自己不够仔细。" },
      { id: "pri_plan", label: "自己的晚间随手清单写好即可，不反复美化排版", worry: "担心：清单不够整齐，就像自己没有安排好生活。" },
      { id: "pri_repair", label: "作业拉扯后跟孩子说一句“刚才我催太急了，歇两分钟再看这一道”", worry: "担心：主动放软语气会让孩子更不把时间当回事。" },
      { id: "pri_bookmark", label: "和孩子做一张自用书签，边缘略歪也保留下来", worry: "担心：书签不够精致，这次手工就白做了。" },
      { id: "pri_bookshelf", label: "休闲读物放回书架即可，不再按高矮重排", worry: "担心：书架不够齐整，显得家里没有秩序。" },
    ],
  },
  teen: {
    id: "teen",
    shortLabel: "初高中",
    label: "初高中青春期",
    ageRange: "初高中",
    audienceNote: "青春期孩子追求自主节奏，电子产品拉锯与升学压力叠加，高投入家长常在“想托底”与“怕说错话”之间反复内耗。",
    triggerScene: "孩子回房间关上门、周末多刷了一会儿手机或一次月考成绩波动，心里转眼涌起升学焦虑，想敲门讲道理又怕一句话闹僵。",
    refereeThought: "都快中高考了他还这么不紧不慢，我现在管不住他、沟通也总谈崩，以后考不好全怪我没引导好。",
    gentleReframe: "青春期的自主节奏本就会有摇摆，一次测验或一个周末的松懈定不了人生；留住能对话的门缝，比今晚当下说服他更有力量。",
    friendComfort: "面对半大不小的孩子，既担心他未来又怕说重了伤感情，你夹在中间真的扛了太多无声的压力。",
    selfCheckFocusNote: "初高中常见消耗点：把自我价值押在成绩起伏上、硬忍委屈后情绪爆发，以及对自主节奏与电子产品的不安。",
    microExperiments: [
      { id: "teen_room", label: "孩子书桌略乱时，今晚不推门顺手替他整理桌面", worry: "担心：不帮他收好桌面，他学习效率低、越来越散漫。" },
      { id: "teen_listen", label: "聊天遇到不认同的小观点，先听完不急着给出“正确建议”", worry: "担心：不急着点破问题，他会以为我默认了错误想法。" },
      { id: "teen_dinner", label: "今晚餐桌上不主动提成绩或排名，只聊一件生活日常", worry: "担心：不趁吃饭提醒紧迫感，他会彻底松懈下来。" },
    ],
    safeExperiments: [
      { id: "teen_desk", label: "孩子书桌上的装饰按他喜欢的方式放，不替他对齐", worry: "担心：摆放不整齐，就显得生活没有秩序。" },
      { id: "teen_one_sentence", label: "给孩子分享一句轻松的日常见闻，不反复润色措辞", worry: "担心：表达不够好，聊天就会冷场。" },
      { id: "teen_chat", label: "刻意留出一顿不谈学习进度的晚饭，只聊彼此轻松的见闻", worry: "担心：不抓住机会督促，进度一落千丈来不及补。" },
      { id: "teen_repair", label: "发消息或当面补一句“刚才我焦虑成绩话重了，其实是担心你太累”", worry: "担心：向青春期孩子解释自己的焦虑，以后更没法立规矩。" },
      { id: "teen_doodle", label: "自己随手画的小涂鸦有一笔画歪，不重新画", worry: "担心：画得不够好，就没有留下来的价值。" },
      { id: "teen_album", label: "家庭相册留一张表情自然的照片，不要求重拍", worry: "担心：照片没有人人都好看，回忆就记录得不够好。" },
    ],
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

const WORKSHOP_GUIDES = {
  referee: {
    explainerId: "SA-10",
    courseId: "scale_emotion_stress_explainers",
    sectionId: "SA-10",
    courseUrl: "/subpackages/pilot/pages/course-detail/index?id=scale_emotion_stress_explainers&section=SA-10",
    title: "看 66 秒动画说明：完美主义高标准与不一致感",
    duration: "约 66 秒",
    steps: "1. 先把脑子里责备自己的原话点按外化，移进“内在裁判”区，不急着反驳。\n2. 拖动音量滑轨从高处拧低（比如调到 3 格），也可以点“温和听一遍”放慢语气。\n3. 选一件安全小事或补一句具体情境，点保存就能看回应。",
    stepsList: [
      "先把脑子里责备自己的原话点按外化，移进“内在裁判”区，不急着反驳。",
      "拖动音量滑轨把声音拧低（例如从 10 调到 3），可点“温和听一遍”感受语气变化。",
      "选一件低后果小事或补一句具体情境，保存后即可收到三段回应。",
    ],
    vague: "今天很烦，又没做好。",
    concrete: "九点半催数学作业没忍住拔高声音，脑子里骂“我真没耐心”，外化后把音量拧到 3 格先缓了一口气。",
    prompt: "先点按把那句苛责外化放进裁判区，再拉低音量，在下方补一句具体情境。",
    dismissLabel: "已了解，开始调音",
  },
  pie: {
    explainerId: "T-04",
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-04",
    courseUrl: "/subpackages/pilot/pages/course-detail/index?id=guide_miniprogram_walkthrough&section=T-04",
    title: "看 95 秒动画示范：价值饼图与微瑕小事",
    duration: "约 95 秒",
    steps: "1. 在圆盘上直接点选或向外拖动一块扇区，感受单块偏大时整张圆盘的晃动。\n2. 切到“想松动一点”，点“切开新一块”留回休息或兴趣的位置，也可任选两块无缝合并命名。\n3. 在底部写一句你的观察，保存后即可看到回应。",
    stepsList: [
      "在饼图上直接触摸拖出或点选任意扇区，看看某一块占去大半时的失衡感。",
      "可点击下方角色“切开新一块”，或用“合并两块”把两个相近角色合为一块并自定义命名（总和恒为 100%）。",
      "切换「现在的分配 / 想松动一点」双态对照，在底部写一句你的观察保存。",
    ],
    vague: "整天围着家里转，好累。",
    concrete: "妈妈角色占了七成多，孩子一顶嘴我就慌；我想把“独处喘息”切出一小块，再把“身体与休息”留出来。",
    prompt: "先在圆盘上点住一块往外拉出看看，再切开或合并两块，在底部写一句你的发现。",
    dismissLabel: "已了解，开始摆圆盘",
  },
  experiment: {
    explainerId: "T-04",
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-04",
    courseUrl: "/subpackages/pilot/pages/course-detail/index?id=guide_miniprogram_walkthrough&section=T-04",
    title: "看 95 秒动画示范：价值饼图与微瑕小事",
    duration: "约 95 秒",
    steps: "1. 从下方安全清单挑一件不触碰安全与承诺的低后果小事。\n2. 拖动事前担心刻度，写下做前最担心的念头。\n3. 试做后补上事后感受刻度与“实际发生”，用极简两行对照看看现实。",
    stepsList: [
      "从安全清单选一件不影响安全、基本照护和承诺的低后果小事。",
      "记下事前有多担心（0–10）和脑中担心的画面。",
      "做完或回想一次类似经历，填上事后感受与“实际发生”两行对照。",
    ],
    vague: "担心不好，后来还行。",
    concrete: "客厅留了一点乱没收，本来担心家人抱怨（7/10）；实际吃完饭大家聊了会儿天，没人提这件事（2/10）。",
    prompt: "先选一件安全小事，填下“担心会发生”和“实际发生”，两行对照就够。",
    dismissLabel: "已了解，开始记录",
  },
  up: {
    explainerId: "T-03",
    courseId: "guide_miniprogram_walkthrough",
    sectionId: "T-03",
    courseUrl: "/subpackages/pilot/pages/course-detail/index?id=guide_miniprogram_walkthrough&section=T-03",
    title: "看 95 秒动画示范：自我关怀双步书写",
    duration: "约 95 秒",
    steps: "1. 先拉情绪温度、点出身体的紧绷部位；若到 8 分会先切出 1 分钟着陆暂停。\n2. 跟着 30 秒呼吸倒计时（吸 4 秒、呼 6 秒）先让身体缓下来。\n3. 先写给好朋友，再点“翻转给自己”，完成三句温柔轻填空。",
    stepsList: [
      "先拉此刻情绪温度并点出身体的紧绷位置；到 8 分时自动切出 1 分钟着陆暂停。",
      "跟着 30 秒呼吸倒计时（吸 4 秒 / 呼 6 秒）先让胸口和肩膀松一点。",
      "写一句安慰好朋友的话，点“翻转给自己”带入三句温柔轻填空再保存。",
    ],
    vague: "今天很焦虑，希望放松。",
    concrete: "胸口发紧到 8 分，先做完着陆和 30 秒呼吸降下来一点；换作好朋友我会说你已经撑了一天，现在也这样告诉自己。",
    prompt: "先照顾身体和呼吸，再把安慰朋友的话翻转给自己写下来。",
    dismissLabel: "已了解，先降降温",
  },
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

function loadPieSnapshots() {
  const saved = readScopedStorage(STORAGE_KEYS.pieSnapshots, []);
  return Array.isArray(saved) ? saved : [];
}

function savePieSnapshot(entry) {
  const list = loadPieSnapshots().slice(0, 19);
  const nowLabel = formatMonthDay(new Date());
  const item = {
    id: `pie-${Date.now()}`,
    dateLabel: nowLabel,
    savedAt: nowLabel,
    modeLabel: entry.modeLabel || "现在的分配",
    summary: String(entry.summary || "").slice(0, 160),
    note: String(entry.note || "").slice(0, 140),
  };
  list.unshift(item);
  writeScopedStorage(STORAGE_KEYS.pieSnapshots, list);
  return list;
}

function replacePieSnapshots(rawList) {
  const items = (Array.isArray(rawList) ? rawList : [])
    .filter((item) => item && typeof item === "object" && String(item.summary || "").trim())
    .slice(0, 20)
    .map((item, idx) => ({
      id: String(item.id || `pie-cloud-${idx}`),
      dateLabel: String(item.dateLabel || item.savedAt || item.saved_at || "近期"),
      savedAt: String(item.savedAt || item.saved_at || item.dateLabel || "近期"),
      modeLabel: String(item.modeLabel || item.mode_label || "现在的分配"),
      summary: String(item.summary || "").trim().slice(0, 160),
      note: String(item.note || "").trim().slice(0, 140),
    }));
  writeScopedStorage(STORAGE_KEYS.pieSnapshots, items);
  return items;
}

function loadRefereeRewrites() {
  const saved = readScopedStorage(STORAGE_KEYS.refereeRewrites, []);
  return Array.isArray(saved) ? saved.slice(0, 20) : [];
}

function saveRefereeRewrite(entry = {}) {
  const quote = String(entry.quote || "").trim().slice(0, 120);
  const reply = String(entry.reply || "").trim().slice(0, 160);
  if (!quote && !reply) return loadRefereeRewrites();
  const item = {
    id: entry.id || `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    quote,
    volume: Math.max(0, Math.min(10, Math.round(Number(entry.volume ?? 4) || 0))),
    reply,
    note: String(entry.note || "").trim().slice(0, 120),
    savedAt: entry.savedAt || formatMonthDay(new Date()),
  };
  const next = [item, ...loadRefereeRewrites().filter((row) => row && row.id !== item.id)].slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.refereeRewrites, next);
  return next;
}

function replaceRefereeRewrites(rawList) {
  const items = (Array.isArray(rawList) ? rawList : [])
    .filter((item) => item && typeof item === "object" && (String(item.quote || "").trim() || String(item.reply || "").trim()))
    .slice(0, 20)
    .map((item, idx) => ({
      id: String(item.id || `ref-cloud-${idx}`),
      quote: String(item.quote || "").trim().slice(0, 120),
      volume: Math.max(0, Math.min(10, Math.round(Number(item.volume ?? 4) || 0))),
      reply: String(item.reply || "").trim().slice(0, 160),
      note: String(item.note || "").trim().slice(0, 120),
      savedAt: String(item.savedAt || item.saved_at || "近期"),
    }));
  writeScopedStorage(STORAGE_KEYS.refereeRewrites, items);
  return items;
}

function loadCoolDownNotes() {
  const saved = readScopedStorage(STORAGE_KEYS.coolDownNotes, []);
  return Array.isArray(saved) ? saved.slice(0, 20) : [];
}

function saveCoolDownNote(entry = {}) {
  const selfNotice = String(entry.self_notice || "").trim().slice(0, 140);
  const selfCommon = String(entry.self_common || "").trim().slice(0, 140);
  const selfKind = String(entry.self_kind || "").trim().slice(0, 160);
  const note = String(entry.note || "").trim().slice(0, 120);
  if (!selfNotice && !selfKind && !note) return loadCoolDownNotes();
  const item = {
    id: entry.id || `cool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    temp: Math.max(0, Math.min(10, Math.round(Number(entry.temp ?? 6) || 0))),
    body_parts: Array.isArray(entry.body_parts)
      ? entry.body_parts.map((p) => String(p || "").trim()).filter(Boolean).slice(0, 8)
      : [],
    friend_text: String(entry.friend_text || "").trim().slice(0, 140),
    self_notice: selfNotice,
    self_common: selfCommon,
    self_kind: selfKind,
    note,
    savedAt: entry.savedAt || formatMonthDay(new Date()),
  };
  const next = [item, ...loadCoolDownNotes().filter((row) => row && row.id !== item.id)].slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.coolDownNotes, next);
  return next;
}

function replaceCoolDownNotes(rawList) {
  const items = (Array.isArray(rawList) ? rawList : [])
    .filter((item) => item && typeof item === "object" && (String(item.self_notice || "").trim() || String(item.self_kind || "").trim() || String(item.note || "").trim()))
    .slice(0, 20)
    .map((item, idx) => ({
      id: String(item.id || `cool-cloud-${idx}`),
      temp: Math.max(0, Math.min(10, Math.round(Number(item.temp ?? 6) || 0))),
      body_parts: Array.isArray(item.body_parts) ? item.body_parts.filter((p) => typeof p === "string").slice(0, 8) : [],
      friend_text: String(item.friend_text || "").trim().slice(0, 140),
      self_notice: String(item.self_notice || "").trim().slice(0, 140),
      self_common: String(item.self_common || "").trim().slice(0, 140),
      self_kind: String(item.self_kind || "").trim().slice(0, 160),
      note: String(item.note || "").trim().slice(0, 120),
      savedAt: String(item.savedAt || item.saved_at || "近期"),
    }));
  writeScopedStorage(STORAGE_KEYS.coolDownNotes, items);
  return items;
}

function loadTonightPhrases() {
  const saved = readScopedStorage(STORAGE_KEYS.tonightPhrases, []);
  return Array.isArray(saved) ? saved : [];
}

function saveTonightPhrase(phrase) {
  const clean = String(phrase || "").trim();
  if (!clean) return loadTonightPhrases();
  const existing = loadTonightPhrases().filter((item) => item !== clean);
  const next = [clean, ...existing].slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.tonightPhrases, next);
  return next;
}

function replaceTonightPhrases(rawList) {
  const seen = new Set();
  const next = [];
  (Array.isArray(rawList) ? rawList : []).forEach((item) => {
    const clean = typeof item === "string"
      ? item.trim()
      : String((item && (item.text || item.phrase)) || "").trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      next.push(clean);
    }
  });
  const sliced = next.slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.tonightPhrases, sliced);
  return sliced;
}

function loadCustomSwapCards() {
  const saved = readScopedStorage(STORAGE_KEYS.customSwapCards, []);
  return Array.isArray(saved) ? saved.slice(0, 20) : [];
}

function saveCustomSwapCard(card = {}) {
  const scene = String(card.scene || "").trim();
  const rawPhrase = String(card.raw_phrase || "").trim().slice(0, 80);
  const betterPhrase = String(card.better_phrase || "").trim().slice(0, 120);
  if (!scene || !rawPhrase || !betterPhrase) return loadCustomSwapCards();
  const savedCard = {
    id: card.id || `custom-swap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    scene,
    raw_phrase: rawPhrase,
    better_phrase: betterPhrase,
    isCustom: true,
    createdAt: new Date().toISOString(),
  };
  const next = [savedCard, ...loadCustomSwapCards().filter((item) => item.id !== savedCard.id)].slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.customSwapCards, next);
  return next;
}

function replaceCustomSwapCards(rawList) {
  const seen = new Set();
  const next = [];
  (Array.isArray(rawList) ? rawList : []).forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const scene = String(item.scene || "").trim();
    const rawPhrase = String(item.raw_phrase || "").trim().slice(0, 80);
    const betterPhrase = String(item.better_phrase || "").trim().slice(0, 120);
    if (!scene || !rawPhrase || !betterPhrase) return;
    const id = String(item.id || `custom-swap-cloud-${idx}`).trim();
    if (seen.has(id)) return;
    seen.add(id);
    next.push({
      id,
      scene,
      raw_phrase: rawPhrase,
      better_phrase: betterPhrase,
      isCustom: true,
      createdAt: String(item.createdAt || item.created_at || new Date().toISOString()),
    });
  });
  const sliced = next.slice(0, 20);
  writeScopedStorage(STORAGE_KEYS.customSwapCards, sliced);
  return sliced;
}

function removeCustomSwapCard(id) {
  const next = loadCustomSwapCards().filter((item) => item.id !== id);
  writeScopedStorage(STORAGE_KEYS.customSwapCards, next);
  return next;
}

function sanitizeCardIdList(rawList) {
  const seen = new Set();
  const out = [];
  (Array.isArray(rawList) ? rawList : []).forEach((item) => {
    const clean = typeof item === "string" ? item.trim() : "";
    if (clean && clean.length <= 120 && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  });
  return out.slice(0, 200);
}

function loadSavedKnowledgeCardIds() {
  const saved = readScopedStorage(STORAGE_KEYS.savedKnowledgeCardIds, []);
  return sanitizeCardIdList(saved);
}

function toggleSavedKnowledgeCardId(cardId) {
  const clean = String(cardId || "").trim();
  const current = loadSavedKnowledgeCardIds();
  if (!clean) return { ids: current, saved: false };
  const exists = current.includes(clean);
  const next = exists ? current.filter((id) => id !== clean) : [clean, ...current].slice(0, 200);
  writeScopedStorage(STORAGE_KEYS.savedKnowledgeCardIds, next);
  return { ids: next, saved: !exists };
}

function replaceSavedKnowledgeCardIds(rawList) {
  const next = sanitizeCardIdList(rawList);
  writeScopedStorage(STORAGE_KEYS.savedKnowledgeCardIds, next);
  return next;
}

function loadReadKnowledgeCardIds() {
  const saved = readScopedStorage(STORAGE_KEYS.readKnowledgeCardIds, []);
  return sanitizeCardIdList(saved);
}

function markKnowledgeCardRead(cardId) {
  const clean = String(cardId || "").trim();
  const current = loadReadKnowledgeCardIds();
  if (!clean || current.includes(clean)) return current;
  const next = [clean, ...current].slice(0, 200);
  writeScopedStorage(STORAGE_KEYS.readKnowledgeCardIds, next);
  return next;
}

function replaceReadKnowledgeCardIds(rawList) {
  const next = sanitizeCardIdList(rawList);
  writeScopedStorage(STORAGE_KEYS.readKnowledgeCardIds, next);
  return next;
}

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

// 严格对齐后端 POST /api/perfectionism/state 基础五键 + P7-02 九项扩展键契约（无数据时仅保留基础五键兼容旧单测）。
function buildCloudStatePayload(snapshot = {}) {
  const base = snapshot.baseCloudState && typeof snapshot.baseCloudState === "object"
    ? snapshot.baseCloudState
    : (loadCloudSyncMeta().state || null);
  const valueWeights = slicesToWeightMap(snapshot.slices);
  const judgeScales = {};
  if (snapshot.refereeVolume !== undefined && snapshot.refereeVolume !== null) {
    judgeScales.volume = Math.max(0, Math.min(10, Math.round(Number(snapshot.refereeVolume) || 0)));
  }
  const worryBefore = snapshot.expectedSeverity !== undefined && snapshot.expectedSeverity !== null
    ? snapshot.expectedSeverity
    : snapshot.worryScore;
  if (worryBefore !== undefined && worryBefore !== null) {
    judgeScales.worry_before = Math.max(0, Math.min(10, Math.round(Number(worryBefore) || 0)));
  }
  if (snapshot.expectedDistress !== undefined && snapshot.expectedDistress !== null) {
    judgeScales.expected_distress = Math.max(0, Math.min(10, Math.round(Number(snapshot.expectedDistress) || 0)));
  }
  const afterRecorded = Boolean(snapshot.afterRecorded !== undefined ? snapshot.afterRecorded : snapshot.afterWorrySet);
  const worryAfter = snapshot.actualSeverity !== undefined && snapshot.actualSeverity !== null
    ? snapshot.actualSeverity
    : snapshot.afterWorryScore;
  if (afterRecorded && worryAfter !== undefined && worryAfter !== null) {
    judgeScales.worry_after = Math.max(0, Math.min(10, Math.round(Number(worryAfter) || 0)));
  }
  if (afterRecorded && snapshot.actualDistress !== undefined && snapshot.actualDistress !== null) {
    judgeScales.actual_distress = Math.max(0, Math.min(10, Math.round(Number(snapshot.actualDistress) || 0)));
  }
  if (snapshot.coolingTemp !== undefined && snapshot.coolingTemp !== null) {
    judgeScales.cooling_temp = Math.max(0, Math.min(10, Math.round(Number(snapshot.coolingTemp) || 0)));
  }
  const grid = {};
  const selectedIds = Array.isArray(snapshot.selfCheckIds) ? snapshot.selfCheckIds : loadSelfCheckSelection();
  SELF_CHECK_TILES.forEach((tile, idx) => {
    grid[String(idx + 1)] = selectedIds.includes(tile.id);
  });
  const imperfectionList = Array.isArray(snapshot.imperfectionList) ? snapshot.imperfectionList.slice(0, 20) : [];
  const repairRecords = Array.isArray(snapshot.repairRecords) ? snapshot.repairRecords.slice(0, 20) : [];
  const payload = {
    value_weights: valueWeights,
    judge_scales: judgeScales,
    imperfection_list: imperfectionList,
    repair_records: repairRecords,
    self_check_grid: grid,
  };

  const desiredWeights = snapshot.desiredValueWeights && typeof snapshot.desiredValueWeights === "object"
    ? snapshot.desiredValueWeights
    : (snapshot.easeEdited && Array.isArray(snapshot.desiredSlices) ? slicesToWeightMap(snapshot.desiredSlices) : null);
  if (desiredWeights && Object.keys(desiredWeights).length > 0) {
    payload.desired_value_weights = desiredWeights;
  } else if (base && base.desired_value_weights && Object.keys(base.desired_value_weights).length > 0) {
    payload.desired_value_weights = base.desired_value_weights;
  }

  const pieSnapshots = Array.isArray(snapshot.pieSnapshots) ? snapshot.pieSnapshots.slice(0, 20) : null;
  if (pieSnapshots && pieSnapshots.length > 0) {
    payload.pie_snapshots = pieSnapshots;
  } else if (base && Array.isArray(base.pie_snapshots) && base.pie_snapshots.length > 0) {
    payload.pie_snapshots = base.pie_snapshots.slice(0, 20);
  }

  const customSwaps = Array.isArray(snapshot.customSwaps) ? snapshot.customSwaps.slice(0, 20) : null;
  if (customSwaps && (customSwaps.length > 0 || snapshot.includeEmptyCustomSwaps)) {
    payload.custom_swaps = customSwaps;
  } else if (base && Array.isArray(base.custom_swaps) && base.custom_swaps.length > 0) {
    payload.custom_swaps = base.custom_swaps.slice(0, 20);
  }

  const tonightPhrases = Array.isArray(snapshot.tonightPhrases) ? snapshot.tonightPhrases.slice(0, 30) : null;
  if (tonightPhrases && (tonightPhrases.length > 0 || snapshot.includeEmptyTonightPhrases)) {
    payload.tonight_phrases = tonightPhrases;
  } else if (base && Array.isArray(base.tonight_phrases) && base.tonight_phrases.length > 0) {
    payload.tonight_phrases = base.tonight_phrases.slice(0, 30);
  }

  const refereeRewrites = Array.isArray(snapshot.refereeRewrites) ? snapshot.refereeRewrites.slice(0, 20) : null;
  if (refereeRewrites && refereeRewrites.length > 0) {
    payload.referee_rewrites = refereeRewrites;
  } else if (base && Array.isArray(base.referee_rewrites) && base.referee_rewrites.length > 0) {
    payload.referee_rewrites = base.referee_rewrites.slice(0, 20);
  }

  const coolDownNotes = Array.isArray(snapshot.coolDownNotes) ? snapshot.coolDownNotes.slice(0, 20) : null;
  if (coolDownNotes && coolDownNotes.length > 0) {
    payload.cool_down_notes = coolDownNotes;
  } else if (base && Array.isArray(base.cool_down_notes) && base.cool_down_notes.length > 0) {
    payload.cool_down_notes = base.cool_down_notes.slice(0, 20);
  }

  const savedCardIds = Array.isArray(snapshot.savedKnowledgeCardIds) ? sanitizeCardIdList(snapshot.savedKnowledgeCardIds) : null;
  if (savedCardIds && (savedCardIds.length > 0 || snapshot.includeEmptySavedCards)) {
    payload.saved_knowledge_card_ids = savedCardIds;
  } else if (base && Array.isArray(base.saved_knowledge_card_ids) && base.saved_knowledge_card_ids.length > 0) {
    payload.saved_knowledge_card_ids = sanitizeCardIdList(base.saved_knowledge_card_ids);
  }

  const readCardIds = Array.isArray(snapshot.readKnowledgeCardIds) ? sanitizeCardIdList(snapshot.readKnowledgeCardIds) : null;
  if (readCardIds && readCardIds.length > 0) {
    payload.read_knowledge_card_ids = readCardIds;
  } else if (base && Array.isArray(base.read_knowledge_card_ids) && base.read_knowledge_card_ids.length > 0) {
    payload.read_knowledge_card_ids = sanitizeCardIdList(base.read_knowledge_card_ids);
  }

  if (base && base.weekly_plan_anchors !== undefined && typeof base.weekly_plan_anchors === "object" && base.weekly_plan_anchors !== null) {
    payload.weekly_plan_anchors = base.weekly_plan_anchors;
  }

  return payload;
}

function mergeCloudAndLocalState(cloudState = {}, localState = {}, overrideKeys = []) {
  const cloud = cloudState && typeof cloudState === "object" ? cloudState : {};
  const local = localState && typeof localState === "object" ? localState : {};
  const overrides = new Set(Array.isArray(overrideKeys) ? overrideKeys : []);
  const mergeList = (a = [], b = [], limit = 20) => {
    const seen = new Set();
    const out = [];
    [...(Array.isArray(b) ? b : []), ...(Array.isArray(a) ? a : [])].forEach((item) => {
      const key = item && typeof item === "object" && item.id
        ? `id:${item.id}`
        : (typeof item === "string" ? `s:${item.trim()}` : `j:${JSON.stringify(item)}`);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    });
    return out.slice(0, limit);
  };
  const hasLocalWeights = local.value_weights && Object.keys(local.value_weights).length > 0;
  const merged = {
    value_weights: hasLocalWeights ? local.value_weights : (cloud.value_weights || {}),
    judge_scales: { ...(cloud.judge_scales || {}), ...(local.judge_scales || {}) },
    imperfection_list: mergeList(cloud.imperfection_list, local.imperfection_list, 20),
    repair_records: mergeList(cloud.repair_records, local.repair_records, 20),
    self_check_grid: { ...(cloud.self_check_grid || {}), ...(local.self_check_grid || {}) },
  };

  const hasLocalDesired = local.desired_value_weights && Object.keys(local.desired_value_weights).length > 0;
  if (hasLocalDesired || (cloud.desired_value_weights && Object.keys(cloud.desired_value_weights).length > 0)) {
    merged.desired_value_weights = hasLocalDesired ? local.desired_value_weights : cloud.desired_value_weights;
  }
  if (local.pie_snapshots || cloud.pie_snapshots) {
    merged.pie_snapshots = overrides.has("pie_snapshots")
      ? (local.pie_snapshots || [])
      : mergeList(cloud.pie_snapshots, local.pie_snapshots, 20);
  }
  if (local.custom_swaps !== undefined || cloud.custom_swaps !== undefined) {
    merged.custom_swaps = overrides.has("custom_swaps")
      ? (Array.isArray(local.custom_swaps) ? local.custom_swaps : [])
      : mergeList(cloud.custom_swaps, local.custom_swaps, 20);
  }
  if (local.tonight_phrases !== undefined || cloud.tonight_phrases !== undefined) {
    merged.tonight_phrases = overrides.has("tonight_phrases")
      ? (Array.isArray(local.tonight_phrases) ? local.tonight_phrases : [])
      : mergeList(cloud.tonight_phrases, local.tonight_phrases, 30);
  }
  if (local.referee_rewrites || cloud.referee_rewrites) {
    merged.referee_rewrites = overrides.has("referee_rewrites")
      ? (local.referee_rewrites || [])
      : mergeList(cloud.referee_rewrites, local.referee_rewrites, 20);
  }
  if (local.cool_down_notes || cloud.cool_down_notes) {
    merged.cool_down_notes = overrides.has("cool_down_notes")
      ? (local.cool_down_notes || [])
      : mergeList(cloud.cool_down_notes, local.cool_down_notes, 20);
  }
  if (local.saved_knowledge_card_ids !== undefined || cloud.saved_knowledge_card_ids !== undefined) {
    merged.saved_knowledge_card_ids = overrides.has("saved_knowledge_card_ids")
      ? sanitizeCardIdList(local.saved_knowledge_card_ids)
      : sanitizeCardIdList([...(local.saved_knowledge_card_ids || []), ...(cloud.saved_knowledge_card_ids || [])]);
  }
  if (local.read_knowledge_card_ids !== undefined || cloud.read_knowledge_card_ids !== undefined) {
    merged.read_knowledge_card_ids = sanitizeCardIdList([
      ...(local.read_knowledge_card_ids || []),
      ...(cloud.read_knowledge_card_ids || []),
    ]);
  }
  if (local.weekly_plan_anchors !== undefined || cloud.weekly_plan_anchors !== undefined) {
    merged.weekly_plan_anchors = local.weekly_plan_anchors !== undefined
      ? local.weekly_plan_anchors
      : cloud.weekly_plan_anchors;
  }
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
  scopedStorageKey,
  PENDING_CLINICAL_BANNER_TEXT,
  PENDING_CLINICAL_CARD_IDS,
  SELF_CHECK_GRID_META,
  SELF_CHECK_TILES,
  CHILD_STAGE_OPTIONS,
  CHILD_STAGE_PROFILES,
  getChildStageProfile,
  loadChildStage,
  saveChildStage,
  getMiniProgramEnvVersion,
  canShowPendingClinicalContent,
  isPendingClinicalCard,
  FEATURED_CARDS_FALLBACK,
  MICRO_EXPERIMENT_OPTIONS,
  SAFE_EXPERIMENT_OPTIONS,
  CUSTOM_SAFE_EXPERIMENT_ID,
  PIE_PRESET_ROLES,
  PIE_SLICE_COLORS,
  PIE_INITIAL_NOW,
  PIE_INITIAL_EASE,
  PIE_MIN_SLICE_PCT,
  BODY_TENSION_OPTIONS,
  GROUNDING_STEPS,
  WORKSHOP_GUIDES,
  DEFAULT_PRACTICE_ENTRIES,
  normalizePieSlices,
  updatePieSlicePercent,
  mergePieSlices,
  computePieBoundaries,
  hitTestPieBoundary,
  dragPieBoundary,
  describePieBalance,
  buildCloudStatePayload,
  mergeCloudAndLocalState,
  loadCloudSyncMeta,
  pullPerfectionismCloudState,
  pushPerfectionismCloudState,
  patchPerfectionismCloudFields,
  formatMonthDay,
  formatTwoWeekRange,
  loadSelfCheckSelection,
  saveSelfCheckSelection,
  loadLatestThought,
  saveLatestThought,
  loadPracticeLogs,
  appendPracticeLog,
  filterExperimentLogs,
  updateExperimentLogActual,
  saveExperimentLogActual,
  resolveRecurringQuote,
  loadPieSnapshots,
  savePieSnapshot,
  replacePieSnapshots,
  loadRefereeRewrites,
  saveRefereeRewrite,
  replaceRefereeRewrites,
  loadCoolDownNotes,
  saveCoolDownNote,
  replaceCoolDownNotes,
  loadTonightPhrases,
  saveTonightPhrase,
  replaceTonightPhrases,
  loadCustomSwapCards,
  saveCustomSwapCard,
  replaceCustomSwapCards,
  removeCustomSwapCard,
  loadSavedKnowledgeCardIds,
  toggleSavedKnowledgeCardId,
  replaceSavedKnowledgeCardIds,
  loadReadKnowledgeCardIds,
  markKnowledgeCardRead,
  replaceReadKnowledgeCardIds,
};
