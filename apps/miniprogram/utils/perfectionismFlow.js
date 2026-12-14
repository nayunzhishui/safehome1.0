// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
const { isLoggedIn, getAuthUser, captureAuthSession, isCurrentAuthSession } = require("./authGuard");
const P = "safehome:perfectionism", S = "safehome:";
const STORAGE_KEYS = {
 selfCheck: P + "SelfCheck", practiceLogs: P + "PracticeLogs", latestThought: P + "LatestThought",
 pieSnapshots: P + "PieSnapshots", refereeRewrites: P + "RefereeRewrites", coolDownNotes: P + "CoolDownNotes",
 ruleRewrites: P + "RuleRewrites", bedtimeClosures: P + "BedtimeClosures", tonightPhrases: S + "tonightPhrases",
 customSwapCards: S + "customSwapCards", savedKnowledgeCardIds: S + "savedKnowledgeCardIds", readKnowledgeCardIds: S + "readKnowledgeCardIds",
 childStage: P + "ChildStage", workshopMastery: P + "WorkshopMastery", ifThenAnchors: P + "IfThenAnchors",
 effectivePhrases: P + "EffectivePhrases", preventionNotes: P + "PreventionNotes", repairRecords: S + "ppRepairRecords",
 selfCheckHistory: P + "SelfCheckHistory", customScenes: P + "CustomScenes",
 cloudVersion: P + "CloudVersion", cloudDirty: P + "CloudDirty", cloudState: P + "CloudState",
 cloudSynced: P + "CloudSynced", cloudBudget: P + "CloudBudget",
};
const STATE_BUDGET_EXCEEDED_MESSAGE = "云端记录已达 64 KB 上限，新内容已暂存本机，可先清理不需要的旧条后再同步。";
const PENDING_CLINICAL_BANNER_TEXT = "内部访谈预览（待临床审校）";
const SELF_CHECK_GRID_META = {
 schema: "safehome.parenting-perfectionism-grid.v1", version: "2026.11-l0-grid-v1", serviceLevel: "L0",
 displayName: "养育完美主义九宫格自检（非计分）", reviewStatus: "approved", governanceReviewStatus: "approved", enabledForProduction: true,
 openingTitle: "保留用心，松动完美",
 openingCopy: "想把孩子照顾好，本身是一份很珍贵的用心。下面 9 个画面不是给你打分，也不是给你贴“完美主义父母”标签；请只勾选最近让你觉得紧绷或消耗的日常瞬间，再选出 1–2 格作为本周最想松动的一小步。",
 focusPrompt: "不需要一次全改，先圈出此刻最耗神、最想先松动一点的 1–2 个格子。",
 boundaryNotice: "这里用于梳理日常养育里最耗神的几个瞬间，帮助聚焦眼下最想松动的一小处。",
};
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
 mappedCardIds, cardId: mappedCardIds[0], reviewStatus: "approved", enabledForProduction: true,
}));
function getMiniProgramEnvVersion(envVersionOverride) {
 if (typeof envVersionOverride === "string" && envVersionOverride.trim()) return envVersionOverride.trim().toLowerCase();
 try {
  const info = typeof wx !== "undefined" && typeof wx.getAccountInfoSync === "function" ? wx.getAccountInfoSync() : null;
  const v = info && info.miniProgram && info.miniProgram.envVersion;
  if (typeof v === "string" && v.trim()) return v.trim().toLowerCase();
 } catch (e) {}
 return "develop";
}
const getPerfectionismTopicReleaseState = (ov) => ({ envVersion: getMiniProgramEnvVersion(ov), allowed: true, released: true, showPreviewBanner: false, previewBannerText: "", blockedNotice: "" });
function canShowPendingClinicalContent(ov) {
 const envVersion = getMiniProgramEnvVersion(ov);
 return envVersion === "release"
  ? { envVersion, allowed: false, showPreviewBanner: false, previewBannerText: "", blockedNotice: "该专项练习审校中，敬请期待。" }
  : { envVersion, allowed: true, showPreviewBanner: true, previewBannerText: PENDING_CLINICAL_BANNER_TEXT, blockedNotice: "" };
}
function isPerfectionismCard(c) {
 if (!c) return false;
 if (typeof c === "string") { const id = c.trim(); return Boolean(id) && id.startsWith("pp_"); }
 if (typeof c === "object") { const id = String(c.id || "").trim(), t = String(c.type || "").trim(); return (Boolean(id) && id.startsWith("pp_")) || t === "parent_perfectionism" || t === "perfectionism"; }
 return false;
}
function isPendingClinicalCard(c) {
 return Boolean(c && typeof c === "object" && (c.review_status === "pending_clinical_review" || c.reviewStatus === "pending_clinical_review" || c.enabled_for_production === false || c.enabledForProduction === false));
}
const CHILD_STAGE_OPTIONS = [
 { id: "all", shortLabel: "通用", label: "通用养育", ageRange: "全年龄段" },
 { id: "preschool", shortLabel: "学龄前", label: "学龄前 0–6 岁", ageRange: "0–6 岁" },
 { id: "primary", shortLabel: "小学", label: "小学阶段", ageRange: "小学" },
 { id: "teen", shortLabel: "初高中", label: "初高中青春期", ageRange: "初高中" },
];
const toExps = (rows, p = "") => rows.map(([id, label, worry]) => ({ id, label, worry: p + worry }));
const mkStage = (opt, audienceNote, triggerScene, refereeThought, gentleReframe, friendComfort, selfCheckFocusNote, micro, safe) => ({
 ...opt, audienceNote, triggerScene, refereeThought, gentleReframe, friendComfort, selfCheckFocusNote,
 microExperiments: toExps(micro, "担心："), safeExperiments: toExps(safe, "担心："),
});
const CHILD_STAGE_PROFILES = {
 all: mkStage(CHILD_STAGE_OPTIONS[0],
  "面向高教育投入、高责任感家长：想把孩子照顾好是珍贵的用心，不必把“是不是好父母”押在每一次情绪波动或小岔子上。",
  "孩子突然哭闹、拖延或出现状态起伏时，心里转眼冒出“都是我没带好”，紧接着把所有小事都算成自己的失职。",
  "刚才又没稳住语气，我怎么连这点小事都处理不好，真不是个合格的父母。",
  "刚才那一刻我确实累了、绷紧了，这只说明我此刻需要缓一口气，不抹掉我这一整天的用心照顾。",
  "你今天已经连轴转了一整天，刚才急了一下很正常，缓过来再跟孩子补一句也完全来得及。",
  "覆盖全年龄段养育日常：不需要一次全改，先圈出最近最让你心里一紧的 1–2 个瞬间。",
  [["all_stain","衣服上留一点小污渍，今晚不反复擦","会被觉得邋遢、没把家里打理周全。"],["all_dish","今晚晚饭少做一个菜，给自己省二十分钟","家人会觉得我今天敷衍、没照顾周到。"],["all_repair","跟孩子说一句“刚才我有点急了，现在慢慢来”","承认自己急了会让孩子觉得我没威信。"]],
  [["all_wechat","给朋友的日常问候只检查一遍就发，不反复重读","漏了一个字，别人觉得我粗心不靠谱。"],["all_livingroom","沙发靠垫不必摆齐，今晚保留随手放的样子","看着乱，像把整个生活都搞砸了。"],["all_meal","今晚照常准备饭菜，只省去装饰摆盘","家人觉得我今天不够用心。"],["all_repair","跟孩子温和说一句“刚才我急了，我们重来一次”","主动放软语气会让孩子不再听我的。"],["all_note","自己的日常便笺有一处涂改，不重新誊写","便笺不整齐，显得自己做事不认真。"],["all_photo","给自己留一张日常照片，不反复挑选角度","照片不够好看，这个瞬间就没记好。"]]
 ),
 preschool: mkStage(CHILD_STAGE_OPTIONS[1],
  "学龄前重在安全感与生活节律，绘本共读、精细作息与同龄对比，最容易让高投入家长连喘口气都觉得内疚。",
  "绘本共读时孩子坐不住、辅食没按食谱吃、或入睡比计划表晚了半小时，想到别人家孩子习惯规律，心里转眼涌起“是不是耽误了启蒙黄金期”。",
  "绘本没读完、睡觉又晚了半小时，别家娃生活习惯都养得那么好，我是不是把黄金期耽误了？",
  "0–6 岁孩子的节律本就是波浪式成长，少读两页绘本或晚睡二十分钟，不会抹掉他每天感受到的安稳陪伴。",
  "带着这么小的孩子整天都在消耗体力，今天能把吃喝拉撒安稳接住，你已经做得足够用心了。",
  "学龄前常见消耗点：精细作息表破例、绘本/习惯养成对比焦虑，以及公共场合孩子哭闹带来的他人目光。",
  [["pre_toy","睡前玩具只一起收进大筐，不按颜色大小分类","不按规矩归类，孩子以后会养成邋遢习惯。"],["pre_book","今晚绘本只读孩子翻到的两页，不强求读完整本","没从头读完，今天的亲子阅读启蒙就白费了。"],["pre_outfit","明天出门让孩子穿自己挑的混搭衣服，不反复劝换","出门遇到熟人，别人觉得我连穿衣都没打理好。"]],
  [["pre_toy","玩具收到筐里即可，不再按颜色排列","玩具没有分类，说明我没把生活秩序带好。"],["pre_book","绘本共读跳过孩子没兴趣的几页，顺着聊五分钟就收尾","没有按计划读满二十分钟，耽误了语言发展。"],["pre_meal","照常准备孩子的饭菜，只不做卡通造型摆盘","没做精致造型，显得我不够用心。"],["pre_handoff","一起讲故事时，让伴侣用自己的声音演一个角色","讲法和我不同，故事就不够生动。"],["pre_drawing","亲子涂鸦画出线时，不擦掉重画","画面不整齐，今天的活动就没做好。"],["pre_singing","一起唱熟悉的儿歌时，唱错一句也继续唱","唱得不准确，孩子会觉得我做得不好。"]]
 ),
 primary: mkStage(CHILD_STAGE_OPTIONS[2],
  "小学阶段作业订正、书写工整和时间管理天天摆在眼前，高责任感家长最容易把“每道题都改对”扛成自己的考卷。",
  "晚饭后陪写算术题，本子摊开半天只写了三行、讲过几遍的错题又写歪，手忍不住伸过去替他擦掉重写，语气越催越紧。",
  "这么简单的题讲了三遍还错、字也写不工整，我要是不盯紧，以后学习习惯彻底垮了怎么办？",
  "作业是孩子练手和试错的过程，而不是我的家长考核表。今晚先守住关系不僵，比把每个字擦到完美更重要。",
  "下班回家还要接着盯作业，谁到晚上九点都会心焦。刚才忍不住拔高声音，是因为你太累也太怕他掉队了。",
  "小学阶段常见消耗点：作业订正拉锯、忍不住伸手替孩子纠偏，以及对作息时间表的满分执念。",
  [["pri_handwriting","普通家庭作业容许两个字不够工整，不擦掉让孩子重写","今天放过两个丑字，以后书写习惯就彻底散了。"],["pri_pause","看到作业涂改或走神时，先退后半步默数五秒再开口","不当下提醒纠正，今晚作业要磨蹭到十一点。"],["pri_bag","只提醒一次核对非必需文具，允许孩子自己整理书包顺序","我不亲自二次清点，明天漏带东西老师会怪家长。"]],
  [["pri_handwriting","日常练习本里留下两处不够工整的字，不要求擦掉重写","老师看到字迹不够漂亮，觉得家长在家没管严。"],["pri_group","在家长群分享一句日常趣事，只看一遍就发","措辞不够漂亮，显得自己不够仔细。"],["pri_plan","自己的晚间随手清单写好即可，不反复美化排版","清单不够整齐，就像自己没有安排好生活。"],["pri_repair","作业拉扯后跟孩子说一句“刚才我催太急了，歇两分钟再看这一道”","主动放软语气会让孩子更不把时间当回事。"],["pri_bookmark","和孩子做一张自用书签，边缘略歪也保留下来","书签不够精致，这次手工就白做了。"],["pri_bookshelf","休闲读物放回书架即可，不再按高矮重排","书架不够齐整，显得家里没有秩序。"]]
 ),
 teen: mkStage(CHILD_STAGE_OPTIONS[3],
  "青春期孩子追求自主节奏，电子产品拉锯与升学压力叠加，高投入家长常在“想托底”与“怕说错话”之间反复内耗。",
  "孩子回房间关上门、周末多刷了一会儿手机或一次月考成绩波动，心里转眼涌起升学焦虑，想敲门讲道理又怕一句话闹僵。",
  "都快中高考了他还这么不紧不慢，我现在管不住他、沟通也总谈崩，以后考不好全怪我没引导好。",
  "青春期的自主节奏本就会有摇摆，一次测验或一个周末的松懈定不了人生；留住能对话的门缝，比今晚当下说服他更有力量。",
  "面对半大不小的孩子，既担心他未来又怕说重了伤感情，你夹在中间真的扛了太多无声的压力。",
  "初高中常见消耗点：把自我价值押在成绩起伏上、硬忍委屈后情绪爆发，以及对自主节奏与电子产品的不安。",
  [["teen_room","孩子书桌略乱时，今晚不推门顺手替他整理桌面","不帮他收好桌面，他学习效率低、越来越散漫。"],["teen_listen","聊天遇到不认同的小观点，先听完不急着给出“正确建议”","不急着点破问题，他会以为我默认了错误想法。"],["teen_dinner","今晚餐桌上不主动提成绩或排名，只聊一件生活日常","不趁吃饭提醒紧迫感，他会彻底松懈下来。"]],
  [["teen_desk","孩子书桌上的装饰按他喜欢的方式放，不替他对齐","摆放不整齐，就显得生活没有秩序。"],["teen_one_sentence","给孩子分享一句轻松的日常见闻，不反复润色措辞","表达不够好，聊天就会冷场。"],["teen_chat","刻意留出一顿不谈学习进度的晚饭，只聊彼此轻松的见闻","不抓住机会督促，进度一落千丈来不及补。"],["teen_repair","发消息或当面补一句“刚才我焦虑成绩话重了，其实是担心你太累”","向青春期孩子解释自己的焦虑，以后更没法立规矩。"],["teen_doodle","自己随手画的小涂鸦有一笔画歪，不重新画","画得不够好，就没有留下来的价值。"],["teen_album","家庭相册留一张表情自然的照片，不要求重拍","照片没有人人都好看，回忆就记录得不够好。"]]
 ),
};
const getChildStageProfile = (stageId) => CHILD_STAGE_PROFILES[String(stageId || "").trim().toLowerCase()] || CHILD_STAGE_PROFILES.all;
const loadChildStage = () => { const s = readScopedStorage(STORAGE_KEYS.childStage, "all"); return CHILD_STAGE_PROFILES[s] ? s : "all"; };
const saveChildStage = (stageId) => { const p = getChildStageProfile(stageId); writeScopedStorage(STORAGE_KEYS.childStage, p.id); return p; };
const FEATURED_CARDS_FALLBACK = [
 { id: "K-53", title: "总觉得自己不够好，算完美主义吗？", subtitle: "正常吗" },
 { id: "K-54", title: "为什么越逼自己完美，越容易发火？", subtitle: "为什么会这样" },
 { id: "K-55", title: "误解：松动完美就是放任不管", subtitle: "常见误解" },
];
const MICRO_EXPERIMENT_OPTIONS = toExps([["stain","衣服上留一点小污渍，不反复擦","担心：会被说邋遢。"],["dish","晚饭少做一个菜","担心：家人会觉得我没照顾好。"],["repair","跟孩子说一句“刚才我急了”","担心：孩子会觉得我没威信。"]]);
const CUSTOM_SAFE_EXPERIMENT_ID = "custom_safe_exp";
const SAFE_EXPERIMENT_OPTIONS = toExps([
 ["wechat","给朋友的日常问候只检查一遍就发","担心漏字，对方觉得我不靠谱。"],["livingroom","沙发靠垫随手放好，不必摆齐","担心看着乱，像把生活搞砸了。"],
 ["meal","晚饭照常准备，只省去装饰摆盘","担心家人觉得我今天敷衍。"],["stain","自己的干净衣服有一点褶皱，不反复熨平","担心别人觉得我邋遢。"],
 ["repair","跟孩子说一句“刚才我急了”","担心孩子觉得我没威信。"],["note","自己的日常便笺有一处涂改，不重新誊写","担心便笺不整齐，显得自己不认真。"],
]);
const PIE_PRESET_ROLES = ["职场与专业", "朋友与人际", "身体与休息", "独处喘息", "个人兴趣"];
const PIE_SLICE_COLORS = ["#23666E", "#4C8B8F", "#7AA9A3", "#B59F7E", "#C98A5B", "#6D8394"];
const PIE_INITIAL_NOW = [
 { id: "mother", label: "养育与陪伴", weight: 65, pct: 65, color: PIE_SLICE_COLORS[0] },
 { id: "work", label: "工作与事务", weight: 20, pct: 20, color: PIE_SLICE_COLORS[1] },
 { id: "rest", label: "身体与休息", weight: 15, pct: 15, color: PIE_SLICE_COLORS[3] },
];
const PIE_INITIAL_EASE = PIE_INITIAL_NOW.map((i) => ({ ...i }));
const BODY_TENSION_OPTIONS = ["胸口发紧", "喉咙发堵", "胃部发沉", "肩颈僵硬", "太阳穴发胀", "手心出汗"];
const GROUNDING_STEPS = ["先把双脚平放踩稳地面，感受鞋底或地面托住你。", "轻轻垂下肩膀、松开咬紧的牙关，不用急着想接下来怎么说。", "看看眼前三件颜色柔和的东西，再慢慢吐出一口长气。"];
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
const DEFAULT_RECURRING_QUOTE={label:"记录里出现了 3 次",text:"我必须把每件事都安排好。"};
const MISSING=Symbol("m"),SK=STORAGE_KEYS,isA=Array.isArray,ks=Object.keys,isF=Number.isFinite,mx=Math.max,mn=Math.min,fl=Math.floor,rd=Math.round;
const hasWx=()=>typeof wx!=="undefined"&&typeof wx.getStorageSync==="function";
const signedIn=()=>{if(!hasWx())return false;try{return Boolean(isLoggedIn());}catch(e){return false;}};
const curUid=()=>{if(!hasWx())return"";try{return isLoggedIn()?String((getAuthUser()||{}).id||"").trim():"";}catch(e){return"";}};
const capSess=()=>{if(!hasWx())return{userId:"",token:""};try{return captureAuthSession();}catch(e){return{userId:"",token:""};}};
const sameSess=(s)=>{if(!s)return false;if(!hasWx())return s.userId===""&&s.token==="";try{return Boolean(isCurrentAuthSession(s));}catch(e){return false;}};
function scopedStorageKey(k){if(!signedIn())return`${k}:guest`;const u=curUid();return u?`${k}:user:${u}`:`${k}:user:authenticated`;}
const rRaw=(k,fb)=>{if(!hasWx())return fb;try{const v=wx.getStorageSync(k);return v===""||v===undefined||v===null?fb:v;}catch(e){return fb;}};
const wRaw=(k,v)=>{if(typeof wx==="undefined"||typeof wx.setStorageSync!=="function")return;try{wx.setStorageSync(k,v);}catch(e){}};
const readScopedStorage=(k,fb)=>{const v=rRaw(scopedStorageKey(k),MISSING);return v!==MISSING?v:(signedIn()?fb:rRaw(k,fb));};
const writeScopedStorage=(k,v)=>wRaw(scopedStorageKey(k),v);
const rS=readScopedStorage,wS=writeScopedStorage;
const formatMonthDay=(dt)=>{const d=dt instanceof Date?dt:new Date();return`${d.getMonth()+1} 月 ${d.getDate()} 日`;};
const formatTwoWeekRange=(now)=>{const e=now instanceof Date?now:new Date();return`${formatMonthDay(new Date(e.getTime()-11232e5))} — ${formatMonthDay(e)}`;};
const loadSelfCheckSelection=()=>{const s=rS(SK.selfCheck,null);return isA(s&&s.selectedIds)?s.selectedIds:[];};
function saveSelfCheckSelection(ids){
 const list=isA(ids)?ids:[],first=SELF_CHECK_TILES.find((i)=>list.includes(i.id));
 const p={selectedIds:list,recommendedCardId:first?first.cardId:"pp_inner_referee",updatedAt:new Date().toISOString()};
 wS(SK.selfCheck,p);return p;
}
const loadLatestThought=()=>{const s=rS(SK.latestThought,"");return typeof s==="string"&&s.trim()?s.trim():"你又没忍住吼他，你根本不是个合格的妈妈。";};
const saveLatestThought=(t)=>{const c=String(t||"").trim();if(c)wS(SK.latestThought,c);};
const loadPracticeLogs=()=>{const s=rS(SK.practiceLogs,null);return isA(s)?s:[];};
const clampExp=(v,fb=0)=>v===undefined||v===null||v===""?fb:(isF(Number(v))?mx(0,mn(10,rd(Number(v)))):fb);
function syncExp(e={}){
 const es=clampExp(e.expectedSeverity!==undefined?e.expectedSeverity:e.worryScore,7),ed=clampExp(e.expectedDistress,es),ar=Boolean(e.afterRecorded!==undefined?e.afterRecorded:e.afterWorrySet);
 const as=ar?clampExp(e.actualSeverity!==undefined?e.actualSeverity:e.afterWorryScore,0):0;
 return{expectedSeverity:es,expectedDistress:ed,actualSeverity:as,actualDistress:ar?clampExp(e.actualDistress,as):0,afterRecorded:ar,worryScore:es,afterWorrySet:ar,afterWorryScore:as};
}
const filterExperimentLogs=(logs,lim=3)=>(isA(logs)?logs:[]).filter((i)=>i&&i.kind==="experiment").slice(0,lim);
const fmtExpBody=(e)=>{const s=syncExp(e);return s.afterRecorded?`后果 ${s.expectedSeverity} → 实际 ${s.actualSeverity} / 难受 ${s.expectedDistress} → 实际 ${s.actualDistress}：${e.worryText||"未填"} / ${e.actualText||"待补充"}`:`后果 ${s.expectedSeverity} / 难受 ${s.expectedDistress} → 实际待补：${e.worryText||"未填"} / ${e.actualText||"待补充"}`;};
function updateExperimentLogActual(logs,id,ch){
 return(isA(logs)?logs:[]).map((it)=>{
  if(!it||it.kind!=="experiment"||it.id!==id)return it;
  const p={...(ch||{})};
  if(p.worryScore!==undefined&&p.expectedSeverity===undefined)p.expectedSeverity=p.worryScore;
  if(p.afterWorrySet!==undefined&&p.afterRecorded===undefined)p.afterRecorded=Boolean(p.afterWorrySet);
  if(p.afterWorryScore!==undefined&&p.actualSeverity===undefined)p.actualSeverity=p.afterWorryScore;
  const m={...it,...p,id:it.id,dateLabel:it.dateLabel,kind:"experiment"},rec={...m,...syncExp(m)};
  rec.body=fmtExpBody(rec);return rec;
 });
}
function saveExperimentLogActual(id,ch){const list=updateExperimentLogActual(rS(SK.practiceLogs,[]),id,ch),rec=list.find((i)=>i&&i.kind==="experiment"&&i.id===id);if(!rec)return null;wS(SK.practiceLogs,list);return rec;}
function appendPracticeLog(e){
 const ex=rS(SK.practiceLogs,null),list=isA(ex)?ex.slice(0,199):[];
 const rec={id:`pp-log-${Date.now()}`,dateLabel:formatMonthDay(new Date()),title:e.title||"试了一个小的“不完美”",body:e.body||"已经记下这一次尝试，晚些时候再看看实际发生了什么。",thought:e.thought||"",volumeFrom:e.volumeFrom,volumeTo:e.volumeTo};
 if(e.kind==="experiment"){Object.assign(rec,{kind:"experiment",experimentId:e.experimentId,childStage:e.childStage,isCustomExperiment:Boolean(e.isCustomExperiment),...syncExp(e),worryText:e.worryText||"",actualText:e.actualText||""});rec.body=fmtExpBody(rec);}
 else if(e.kind)rec.kind=e.kind;
 const bid=rec.id;let sfx=1;
 while(list.some((i)=>i&&i.id===rec.id))rec.id=`${bid}-${sfx++}`;
 list.unshift(rec);wS(SK.practiceLogs,list);return rec;
}
function resolveRecurringQuote(){const s=rS(SK.practiceLogs,null),t=isA(s)?s.map((i)=>String(i&&i.thought||"").trim()).filter(Boolean):[];return t.length?{label:`近期记录里记过 ${t.length} 次`,text:t[0]}:DEFAULT_RECURRING_QUOTE;}
const clipStr=(v,n)=>String(v||"").trim().slice(0,n);
const clampInt=(v,lo,hi,fb)=>mx(lo,mn(hi,rd(Number(v??fb)||0)));
const strList=(a,n)=>isA(a)?a.map((v)=>String(v||"").trim()).filter(Boolean).slice(0,n):[];
const makeId=(p)=>`${p}-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
function makeScopedList(key,norm,pfx,lim=200,accStr=false){
 const load=()=>{const s=rS(key,[]);return isA(s)?s.slice(0,lim):[];};
 const save=(e={})=>{const it=norm(e,"");if(!it)return load();const n=[it,...load().filter((r)=>r&&r.id!==it.id)].slice(0,lim);wS(key,n);return n;};
 const replace=(raw)=>{const seen=new Set(),out=[];(isA(raw)?raw:[]).forEach((r,i)=>{const it=((r&&typeof r==="object")||(accStr&&typeof r==="string"))?norm(r,`${pfx}-${i}`):null;if(it&&!seen.has(it.id)){seen.add(it.id);out.push(it);}});const sl=out.slice(0,lim);wS(key,sl);return sl;};
 return{load,save,replace};
}
const loadPieSnapshots=()=>{const s=rS(SK.pieSnapshots,[]);return isA(s)?s:[];};
function savePieSnapshot(e){const list=loadPieSnapshots().slice(0,199),now=formatMonthDay(new Date());list.unshift({id:`pie-${Date.now()}`,dateLabel:now,savedAt:now,modeLabel:e.modeLabel||"现在的分配",summary:String(e.summary||"").slice(0,160),note:String(e.note||"").slice(0,140)});wS(SK.pieSnapshots,list);return list;}
function replacePieSnapshots(raw){const out=(isA(raw)?raw:[]).filter((i)=>i&&typeof i==="object"&&String(i.summary||"").trim()).slice(0,200).map((i,idx)=>({id:String(i.id||`pie-cloud-${idx}`),dateLabel:String(i.dateLabel||i.savedAt||i.saved_at||"近期"),savedAt:String(i.savedAt||i.saved_at||i.dateLabel||"近期"),modeLabel:String(i.modeLabel||i.mode_label||"现在的分配"),summary:clipStr(i.summary,160),note:clipStr(i.note,140)}));wS(SK.pieSnapshots,out);return out;}
const savedDt=(o,fb)=>String(o.savedAt||o.saved_at||(fb?"近期":formatMonthDay(new Date())));
const refereeStore=makeScopedList(SK.refereeRewrites,(i={},fb)=>{const quote=clipStr(i.quote,120),reply=clipStr(i.reply,160);return quote||reply?{id:String(i.id||fb||makeId("ref")),quote,volume:clampInt(i.volume,0,10,4),reply,note:clipStr(i.note,120),savedAt:savedDt(i,fb)}:null;},"ref-cloud");
const coolDownStore=makeScopedList(SK.coolDownNotes,(i={},fb)=>{const self_notice=clipStr(i.self_notice,140),self_kind=clipStr(i.self_kind,160),note=clipStr(i.note,120);return self_notice||self_kind||note?{id:String(i.id||fb||makeId("cool")),temp:clampInt(i.temp,0,10,6),body_parts:isA(i.body_parts)?i.body_parts.filter((p)=>typeof p==="string").map((p)=>p.trim()).filter(Boolean).slice(0,8):[],friend_text:clipStr(i.friend_text,140),self_notice,self_common:clipStr(i.self_common,140),self_kind,note,savedAt:savedDt(i,fb)}:null;},"cool-cloud");
const ruleStore=makeScopedList(SK.ruleRewrites,(i={},fb)=>{
 const id=String(i.id||fb||makeId("rule")),stage=String(i.stage||"all").trim()||"all",savedAt=savedDt(i,"");
 if(i.kind==="exception"){const ec=clipStr(i.exception_clause||i.exceptionClause,140);return ec?{id,kind:"exception",stage,scene:clipStr(i.scene,32)||"作业",exception_clause:ec,savedAt}:null;}
 if(i.kind==="error"){const fact=clipStr(i.fact,140),self_conviction=clipStr(i.self_conviction||i.selfConviction,140),summary=clipStr(i.summary,180);return fact||self_conviction||summary?{id,kind:"error",stage,fact,loads:strList(i.loads,8),self_conviction,stripped:Boolean(i.stripped),next_step:clipStr(i.next_step||i.nextStep,120),child_accepted:clipStr(i.child_accepted||i.childAccepted,120),summary,savedAt}:null;}
 const rigid_rule=clipStr(i.rigid_rule||i.rigidRule,160),flexible_guide=clipStr(i.flexible_guide||i.flexibleGuide,200);
 return rigid_rule||flexible_guide?{id,kind:"guide",stage,rigid_rule,rigid_words:strList(i.rigid_words||i.rigidWords,10),exception_clause:clipStr(i.exception_clause||i.exceptionClause,140),flexible_guide,savedAt}:null;
},"rule-cloud");
const bedtimeStore=makeScopedList(SK.bedtimeClosures,(i={},fb)=>{const worry_text=clipStr(i.worry_text||i.worryText,140),steady_thing=clipStr(i.steady_thing||i.steadyThing,140);return worry_text||steady_thing?{id:String(i.id||fb||makeId("bed")),stage:String(i.stage||"all").trim()||"all",worry_text,steady_thing,drawer_put:Boolean(i.drawer_put??i.drawerPut),drawer_time:clipStr(i.drawer_time||i.drawerTime,32),morning_status:clipStr(i.morning_status||i.morningStatus,32),closing_line:clipStr(i.closing_line||i.closingLine,160),savedAt:savedDt(i,"")}:null;},"bed-cloud");
const pass=(k,p,c,n)=>makeScopedList(k,(i,fb)=>{const o=typeof i==="string"?{note:i}:i;return o&&typeof o==="object"&&ks(o).length?{...o,id:String(o.id||fb||makeId(p)),savedAt:savedDt(o,fb)}:null;},c,n,true);
const prevS=pass(SK.preventionNotes,"prev","prev-c",200),repS=pass(SK.repairRecords,"rep","rep-c",200);
const loadTonightPhrases=()=>{const s=rS(SK.tonightPhrases,[]);return isA(s)?s:[];};
function saveTonightPhrase(p){const c=String(p||"").trim();if(!c)return loadTonightPhrases();const n=[c,...loadTonightPhrases().filter((i)=>i!==c)].slice(0,200);wS(SK.tonightPhrases,n);return n;}
function replaceTonightPhrases(raw){const seen=new Set(),n=[];(isA(raw)?raw:[]).forEach((i)=>{const c=typeof i==="string"?i.trim():String((i&&(i.text||i.phrase))||"").trim();if(c&&!seen.has(c)){seen.add(c);n.push(c);}});const sl=n.slice(0,200);wS(SK.tonightPhrases,sl);return sl;}
const customSwapStore=makeScopedList(SK.customSwapCards,(c={},fb)=>{const scene=String(c.scene||"").trim(),raw_phrase=clipStr(c.raw_phrase,80),better_phrase=clipStr(c.better_phrase,120);return scene&&raw_phrase&&better_phrase?{id:String(c.id||fb||`custom-swap-${Date.now()}-${Math.random().toString(36).slice(2,8)}`).trim(),scene,raw_phrase,better_phrase,isCustom:true,createdAt:String(c.createdAt||c.created_at||new Date().toISOString())}:null;},"custom-swap-cloud");
const removeCustomSwapCard=(id)=>{const n=customSwapStore.load().filter((i)=>i.id!==id);wS(SK.customSwapCards,n);return n;};
function sanitizeCardIdList(raw){const seen=new Set(),out=[];(isA(raw)?raw:[]).forEach((i)=>{const c=typeof i==="string"?i.trim():"";if(c&&c.length<=120&&!seen.has(c)){seen.add(c);out.push(c);}});return out.slice(0,200);}
const loadSavedKnowledgeCardIds=()=>sanitizeCardIdList(rS(SK.savedKnowledgeCardIds,[]));
function toggleSavedKnowledgeCardId(cid){const c=String(cid||"").trim(),cur=loadSavedKnowledgeCardIds();if(!c)return{ids:cur,saved:false};const ex=cur.includes(c),n=ex?cur.filter((id)=>id!==c):[c,...cur].slice(0,200);wS(SK.savedKnowledgeCardIds,n);return{ids:n,saved:!ex};}
const replaceSavedKnowledgeCardIds=(r)=>{const n=sanitizeCardIdList(r);wS(SK.savedKnowledgeCardIds,n);return n;};
const loadReadKnowledgeCardIds=()=>sanitizeCardIdList(rS(SK.readKnowledgeCardIds,[]));
function markKnowledgeCardRead(cid){const c=String(cid||"").trim(),cur=loadReadKnowledgeCardIds();if(!c||cur.includes(c))return cur;const n=[c,...cur].slice(0,200);wS(SK.readKnowledgeCardIds,n);return n;}
const replaceReadKnowledgeCardIds=(r)=>{const n=sanitizeCardIdList(r);wS(SK.readKnowledgeCardIds,n);return n;};
const ANCHOR_ST=new Set(["worked","adjusted","not_triggered",""]);
const nnInt=(v)=>typeof v!=="boolean"&&isF(Number(v))&&Number(v)>=0?fl(Number(v)):0;
const MASTERY_CNT_RE=/^(?:l[1-3]|counts?|total|times|uses|sessions|completions?|completed|days|practices|runs)$|_(?:count|times|days|total|sessions|runs)$/;
function mergeWorkshopMastery(a,b){
 const out={},ob=(r)=>r&&typeof r==="object"&&!isA(r)?r:{},ca=ob(a),cb=ob(b);
 [...new Set([...ks(ca),...ks(cb)])].slice(0,20).forEach((k)=>{
  const key=clipStr(k,64),m={};if(!key)return;
  [ob(ca[k]),ob(cb[k])].forEach((s)=>ks(s).forEach((mk)=>{
   const v=s[mk];
   if(MASTERY_CNT_RE.test(mk))m[mk]=mx(nnInt(m[mk]),nnInt(v));
   else if(typeof v==="number"&&isF(v)&&(v>=0||/delta|change|drop/.test(mk)))m[mk]=v;
   else if(typeof v==="string"&&v.trim())m[mk]=!m[mk]||mk==="last_stamp_code"||((mk.startsWith("last_")||mk==="updated_at")&&v.trim()>m[mk])?v.trim().slice(0,64):m[mk];
  }));
  if("l1"in m||"l2"in m||"l3"in m){m.l1=nnInt(m.l1);m.l2=nnInt(m.l2);m.l3=nnInt(m.l3);m.count=mx(nnInt(m.count),m.l1+m.l2+m.l3);}
  if(ks(m).length)out[key]=m;
 });
 return out;
}
const loadWorkshopMastery=()=>mergeWorkshopMastery(rS(SK.workshopMastery,{}),null);
const saveWorkshopMastery=(m)=>{const n=mergeWorkshopMastery(loadWorkshopMastery(),m);wS(SK.workshopMastery,n);return n;};
const replaceWorkshopMastery=(r)=>{const n=mergeWorkshopMastery(r,null);wS(SK.workshopMastery,n);return n;};
const anchorStore=makeScopedList(SK.ifThenAnchors,(i={},fb)=>{const o=typeof i==="string"?{action:i}:i,trigger=clipStr(o.trigger,140),action=clipStr(o.action,160),rs=String(o.review_status||"").trim();return trigger||action?{id:String(o.id||fb||makeId("anc")),trigger,action,plan_b:clipStr(o.plan_b||o.planB,140),cadence:clipStr(o.cadence,40),review_status:ANCHOR_ST.has(rs)?rs:"",source:clipStr(o.source,40),role:clipStr(o.role,32),day_label:clipStr(o.day_label||o.dayLabel,32),savedAt:savedDt(o,fb)}:null;},"anc-c",50,true);
const epStore=makeScopedList(SK.effectivePhrases,(i={},fb)=>{const o=typeof i==="string"?{text:i}:i,text=clipStr(o.text||o.better_phrase,160);return text?{id:String(o.id||fb||makeId("ep")),scene:clipStr(o.scene,40)||"亲子沟通",text,raw_phrase:clipStr(o.raw_phrase||o.rawPhrase,120),source:clipStr(o.source,40),savedAt:savedDt(o,fb)}:null;},"ep-c",200,true);
function distributeIntegerTotal(vals,tot,minE=1){
 const n=vals.length;if(!n)return[];if(n===1)return[tot];
 const safe=vals.map((v)=>Number(v)>0?Number(v):1),sum=safe.reduce((a,v)=>a+v,0)||n,ex=safe.map((v)=>(v/sum)*tot),f=ex.map((v)=>mx(minE,fl(v)));
 let rem=tot-f.reduce((a,v)=>a+v,0);
 if(rem>0){const o=ex.map((v,i)=>({i,r:v-fl(v)})).sort((a,b)=>b.r-a.r);for(let i=0;i<rem;i+=1)f[o[i%o.length].i]+=1;}
 else if(rem<0){const o=f.map((v,i)=>({i,v})).sort((a,b)=>b.v-a.v);for(let i=0;rem<0&&i<o.length*100;i+=1){const t=o[i%o.length].i;if(f[t]>minE){f[t]-=1;rem+=1;}}}
 return f;
}
function normalizePieSlices(sl){
 const src=isA(sl)&&sl.length?sl:PIE_INITIAL_NOW;
 const list=src.map((it,i)=>{const hp=Number(it.pct)>0,hw=Number(it.weight)>0,b=hp&&(!hw||Number(it.weight)===Number(it.pct))?Number(it.pct):(hw?Number(it.weight):(hp?Number(it.pct):1));return{...it,_b:mx(1,b),color:it.color||PIE_SLICE_COLORS[i%PIE_SLICE_COLORS.length]};});
 const pcts=distributeIntegerTotal(list.map((i)=>i._b),100,1);
 return list.map((it,i)=>{const nx={...it,pct:pcts[i],weight:pcts[i]};delete nx._b;return nx;});
}
function updatePieSlicePercent(sl,tid,tp){
 const norm=normalizePieSlices(sl);if(norm.length<=1)return norm;
 const ti=norm.findIndex((i)=>i.id===tid);if(ti<0)return norm;
 const cl=mx(1,mn(mx(1,100-(norm.length-1)),rd(Number(tp)||1))),oi=[],ob=[];
 norm.forEach((it,i)=>{if(i!==ti){oi.push(i);ob.push(it.pct);}});
 const sc=distributeIntegerTotal(ob,100-cl,1),nx=norm.map((i)=>({...i}));
 nx[ti].pct=nx[ti].weight=cl;oi.forEach((o,p)=>{nx[o].pct=nx[o].weight=sc[p];});return nx;
}
function mergePieSlices(sl,idA,idB,lbl=""){
 const norm=normalizePieSlices(isA(sl)?sl:[]);if(!idA||!idB||idA===idB||norm.length<2)return{slices:norm,mergedId:""};
 const iA=norm.findIndex((i)=>i.id===idA),iB=norm.findIndex((i)=>i.id===idB);if(iA<0||iB<0)return{slices:norm,mergedId:""};
 const fi=mn(iA,iB),sA=norm[iA],sB=norm[iB],mid=`merged-${Date.now()}`,pct=sA.pct+sB.pct;
 const mg={id:mid,label:String(lbl||"").trim()||`${sA.label}与${sB.label}`,weight:pct,pct,color:sA.color||PIE_SLICE_COLORS[fi%PIE_SLICE_COLORS.length]},nx=[];
 norm.forEach((it,i)=>{if(i===fi)nx.push(mg);else if(it.id!==idA&&it.id!==idB)nx.push({...it});});
 return{slices:nx,mergedId:mid};
}
function describePieBalance(sl,pid){
 const norm=normalizePieSlices(sl),lg=norm.slice().sort((a,b)=>b.pct-a.pct)[0]||null,oc=mx(0,norm.length-1),f=norm.find((i)=>i.id===pid)||lg,tail="感受怎样的排布让你今天喘得过气。";
 const pulledSummary=f?(oc>0?`当前「${f.label}」占 ${f.pct}%，其余 ${oc} 块共占 ${mx(0,100-f.pct)}%；点选或拖动任意一块，${tail}`:`当前「${f.label}」占 ${f.pct}%；可以切开新一块，${tail}`):`点选或拖动任意一块，${tail}`;
 return{normalized:norm,dominantSlice:lg,imbalanceHint:"",pulledSummary,compactSummary:norm.map((i)=> `${i.label} ${i.pct}%`).join("、")};
}
const PIE_MIN_SLICE_PCT=5,TWO_PI=Math.PI*2,PIE_START_ANGLE=-Math.PI/2;
const normAng=(diff)=>{const d=((diff+Math.PI)%TWO_PI+TWO_PI)%TWO_PI-Math.PI;return d<-Math.PI?d+TWO_PI:d;};
function computePieBoundaries(sl){
 const norm=normalizePieSlices(sl),n=norm.length;if(n<2)return[];
 const out=[];let a=PIE_START_ANGLE;
 for(let i=0;i<n;i+=1){const e=a+(norm[i].pct/100)*TWO_PI;out.push({boundaryIndex:i,leftIndex:i,rightIndex:(i+1)%n,leftStartAngle:a,angle:e});a=e;}
 return out;
}
function hitTestPieBoundary(sl,x,y,cx=120,r=86,tol=0.24){
 const dx=Number(x)-cx,dy=Number(y)-cx,dist=Math.hypot(dx,dy);if(!isF(dist)||dist<14||dist>r+34)return null;
 const th=Math.atan2(dy,dx);let best=null,bd=Infinity;
 computePieBoundaries(sl).forEach((b)=>{const d=Math.abs(normAng(th-b.angle));if(d<=tol&&d<bd){bd=d;best=b;}});
 return best;
}
function dragPieBoundary(sl,bi,ta,mp=PIE_MIN_SLICE_PCT){
 const norm=normalizePieSlices(sl),n=norm.length;if(n<2)return norm;
 const li=((Number(bi)%n)+n)%n,ri=(li+1)%n,b=computePieBoundaries(norm)[li],pair=norm[li].pct+norm[ri].pct;
 const em=mx(1,mn(rd(Number(mp)||PIE_MIN_SLICE_PCT),fl(pair/2))),ml=pair-em,raw=((((Number(ta)-b.leftStartAngle)%TWO_PI)+TWO_PI)%TWO_PI/TWO_PI)*100;
 const cl=raw>pair?(raw-pair<=100-raw?ml:em):mx(em,mn(ml,rd(raw))),nx=norm.map((i)=>({...i}));
 nx[li].pct=nx[li].weight=cl;nx[ri].pct=nx[ri].weight=pair-cl;return nx;
}
function slicesToWeightMap(sl){const m={};(isA(sl)&&sl.length?normalizePieSlices(sl):[]).forEach((i)=>{const k=String(i.label||i.id||"").trim();if(k)m[k]=clampInt(i.pct,0,100,0);});return m;}
const CLOUD_LIST_KEYS=[
 ["pie_snapshots","pieSnapshots",200,0],["custom_swaps","customSwaps",200,1,"includeEmptyCustomSwaps"],
 ["tonight_phrases","tonightPhrases",200,1,"includeEmptyTonightPhrases"],["referee_rewrites","refereeRewrites",200,0],
 ["cool_down_notes","coolDownNotes",200,0],["rule_rewrites","ruleRewrites",200,0],["bedtime_closures","bedtimeClosures",200,0],
 ["if_then_anchors","ifThenAnchors",50,1],["effective_phrases","effectivePhrases",200,1],
 ["prevention_notes","preventionNotes",200,0],["self_check_history","selfCheckHistory",200,0],["custom_scenes","customScenes",12,1],
];
const ALL_MERGE_LIST_FIELDS=["imperfection_list","repair_records",...CLOUD_LIST_KEYS.map((x)=>x[0]),"saved_knowledge_card_ids","read_knowledge_card_ids"];
function mergeIdList(a=[],b=[],lim=200){
 const seen=new Set(),out=[];
 [...(isA(b)?b:[]),...(isA(a)?a:[])].forEach((it)=>{const k=it&&typeof it==="object"&&it.id?`id:${it.id}`:(typeof it==="string"?`s:${it.trim()}`:`j:${JSON.stringify(it)}`);if(!seen.has(k)){seen.add(k);out.push(it);}});
 return out.slice(0,lim);
}
function buildCloudStatePayload(sn={}){
 const base=sn.baseCloudState&&typeof sn.baseCloudState==="object"?sn.baseCloudState:(loadCloudSyncMeta().state||null),js={};
 const ss=(k,v)=>{if(v!==undefined&&v!==null)js[k]=clampInt(v,0,10,0);};
 ss("volume",sn.refereeVolume);ss("worry_before",sn.expectedSeverity??sn.worryScore);ss("expected_distress",sn.expectedDistress);
 if(Boolean(sn.afterRecorded!==undefined?sn.afterRecorded:sn.afterWorrySet)){ss("worry_after",sn.actualSeverity??sn.afterWorryScore);ss("actual_distress",sn.actualDistress);}
 ss("cooling_temp",sn.coolingTemp);
 const grid={},sids=isA(sn.selfCheckIds)?sn.selfCheckIds:loadSelfCheckSelection();
 SELF_CHECK_TILES.forEach((t,i)=>{grid[String(i+1)]=sids.includes(t.id);});
 const p={value_weights:slicesToWeightMap(sn.slices),judge_scales:js,imperfection_list:isA(sn.imperfectionList)?sn.imperfectionList.slice(0,200):[],repair_records:mergeIdList(base&&base.repair_records,sn.repairRecords||sn.repair_records,200),self_check_grid:grid};
 const des=sn.desiredValueWeights&&typeof sn.desiredValueWeights==="object"?sn.desiredValueWeights:(sn.easeEdited&&isA(sn.desiredSlices)?slicesToWeightMap(sn.desiredSlices):null);
 if(des&&ks(des).length)p.desired_value_weights=des;else if(base&&base.desired_value_weights&&ks(base.desired_value_weights).length)p.desired_value_weights=base.desired_value_weights;
 CLOUD_LIST_KEYS.forEach(([k,c,l,_u,e])=>{
  const arr=isA(sn[c]||sn[k])?(sn[c]||sn[k]).slice(0,l):null;
  if(k==="prevention_notes"){const m=mergeIdList(base&&base[k],arr,l);if(m.length)p[k]=m;return;}
  if(arr&&(arr.length||Boolean(e&&sn[e])))p[k]=arr;else if(base&&isA(base[k])&&base[k].length)p[k]=base[k].slice(0,l);
 });
 const wm=mergeWorkshopMastery(base&&base.workshop_mastery,sn.workshopMastery||sn.workshop_mastery);if(ks(wm).length)p.workshop_mastery=wm;
 const sc=(k,v,ae)=>{const a=isA(v)?sanitizeCardIdList(v):null;if(a&&(a.length||ae))p[k]=a;else if(base&&isA(base[k])&&base[k].length)p[k]=sanitizeCardIdList(base[k]);};
 sc("saved_knowledge_card_ids",sn.savedKnowledgeCardIds,sn.includeEmptySavedCards);sc("read_knowledge_card_ids",sn.readKnowledgeCardIds,false);
 if(base&&base.weekly_plan_anchors&&typeof base.weekly_plan_anchors==="object")p.weekly_plan_anchors=base.weekly_plan_anchors;
 return p;
}
function mergeCloudAndLocalState(cs={},ls={},ok=[]){
 const c=cs&&typeof cs==="object"?cs:{},l=ls&&typeof ls==="object"?ls:{},ov=new Set(isA(ok)?ok:[]),hw=l.value_weights&&ks(l.value_weights).length>0;
 const m={value_weights:hw?l.value_weights:(c.value_weights||{}),judge_scales:{...(c.judge_scales||{}),...(l.judge_scales||{})},imperfection_list:mergeIdList(c.imperfection_list,l.imperfection_list,200),repair_records:mergeIdList(c.repair_records,l.repair_records,200),self_check_grid:{...(c.self_check_grid||{}),...(l.self_check_grid||{})}};
 const hd=l.desired_value_weights&&ks(l.desired_value_weights).length>0;
 if(hd||(c.desired_value_weights&&ks(c.desired_value_weights).length>0))m.desired_value_weights=hd?l.desired_value_weights:c.desired_value_weights;
 CLOUD_LIST_KEYS.forEach(([k,_c,lim,u])=>{if(u?(l[k]!==undefined||c[k]!==undefined):(l[k]||c[k]))m[k]=ov.has(k)?(isA(l[k])?l[k]:[]):mergeIdList(c[k],l[k],lim);});
 if(l.workshop_mastery!==undefined||c.workshop_mastery!==undefined)m.workshop_mastery=mergeWorkshopMastery(c.workshop_mastery,l.workshop_mastery);
 if(l.saved_knowledge_card_ids!==undefined||c.saved_knowledge_card_ids!==undefined)m.saved_knowledge_card_ids=ov.has("saved_knowledge_card_ids")?sanitizeCardIdList(l.saved_knowledge_card_ids):sanitizeCardIdList([...(l.saved_knowledge_card_ids||[]),...(c.saved_knowledge_card_ids||[])]);
 if(l.read_knowledge_card_ids!==undefined||c.read_knowledge_card_ids!==undefined)m.read_knowledge_card_ids=sanitizeCardIdList([...(l.read_knowledge_card_ids||[]),...(c.read_knowledge_card_ids||[])]);
 if(l.weekly_plan_anchors!==undefined||c.weekly_plan_anchors!==undefined){
  const lw=l.weekly_plan_anchors,cw=c.weekly_plan_anchors;
  if(lw&&typeof lw==="object"&&cw&&typeof cw==="object"){const lt=Date.parse(lw.updatedAt||lw.updated_at||""),ct=Date.parse(cw.updatedAt||cw.updated_at||"");m.weekly_plan_anchors=isF(ct)&&(!isF(lt)||ct>lt)?cw:lw;}
  else m.weekly_plan_anchors=lw!==undefined?lw:cw;
 }
 return m;
}
const isObj=(v)=>Boolean(v&&typeof v==="object"&&!isA(v));
const validId=(v)=>(typeof v==="string"&&v.trim().length>0)||(typeof v==="number"&&Number.isSafeInteger(v));
const stripU=(o)=>{const r={};for(const k in o)if(o[k]!==undefined)r[k]=o[k];return r;};
const canonV=(v)=>isA(v)?v.map(canonV):isObj(v)?ks(v).sort().reduce((r,k)=>(v[k]!==undefined&&(r[k]=canonV(v[k])),r),{}):v;
const canon=(v)=>JSON.stringify(canonV(v));
function validW(m){if(!isObj(m))return false;const a=ks(m);if(!a.length)return false;let s=0;for(const k of a){const v=m[k];if(!k.trim()||typeof v!=="number"||!isF(v)||v<0||v>100)return false;s+=v;}return Math.abs(s-100)<=1e-6;}
function diffPerfectionismMerge(base,next,opts={}){
 const b=isObj(base)?base:{},n=isObj(next)?next:{},patch={},deltas={};
 const only=opts.onlyFields instanceof Set?opts.onlyFields:null,rem=opts.allowRemovals,allowRem=(f)=>typeof rem==="boolean"?rem:Boolean(rem instanceof Set&&rem.has(f)),inc=(f)=>!only||only.has(f);
 for(const k of["value_weights","desired_value_weights"])if(inc(k)&&validW(n[k])&&canon(b[k]||{})!==canon(n[k]))patch[k]={...n[k]};
 for(const[k,ok]of[["judge_scales",(_,v)=>typeof v==="number"&&isF(v)&&v>=0&&v<=10],["self_check_grid",(fk,v)=>/^[1-9]$/.test(fk)&&typeof v==="boolean"],["weekly_plan_anchors",(_,v)=>v!==undefined]]){
  if(!inc(k)||!isObj(n[k]))continue;const d={},bk=isObj(b[k])?b[k]:{};
  for(const fk in n[k]){const v=n[k][fk];if(ok(fk,v)&&canon(bk[fk])!==canon(v))d[fk]=v;}
  if(ks(d).length)patch[k]=d;
 }
 if(inc("workshop_mastery")&&isObj(n.workshop_mastery)){
  const bm=isObj(b.workshop_mastery)?b.workshop_mastery:{},absM={};
  for(const wk in n.workshop_mastery){
   const ne=n.workshop_mastery[wk];if(!wk.trim()||!isObj(ne))continue;
   const pe=isObj(bm[wk])?bm[wk]:{},de={},ae={};
   for(const mk in ne){
    const v=ne[mk];
    if(MASTERY_CNT_RE.test(mk)){const df=nnInt(v)-nnInt(pe[mk]);if(df>0)de[mk]=df;}
    else if(mk==="last_stamp_code"||mk==="updated_at"){if(typeof v==="string"&&v.trim()&&v.trim()!==String(pe[mk]||"").trim())de[mk]=v.trim().slice(0,64);}
    else if(v!==undefined&&v!==pe[mk])ae[mk]=v;
   }
   if(ks(de).length)deltas[wk]=de;if(ks(ae).length)absM[wk]=ae;
  }
  if(ks(absM).length)patch.workshop_mastery=absM;
 }
 const scan=(arr)=>{const mI=new Map(),mP=new Map();(isA(arr)?arr:[]).forEach((it)=>{if(isObj(it)){if(validId(it.id)){if(!mI.has(it.id))mI.set(it.id,stripU(it));}else if(!("id"in it)){const c=stripU(it),t=canon(c);if(!mP.has(t))mP.set(t,c);}}else if(typeof it==="string"&&it.trim()){const t=canon(it);if(!mP.has(t))mP.set(t,it);}});return[mI,mP];};
 for(const f of ALL_MERGE_LIST_FIELDS){
  if(!inc(f)||(n[f]===undefined&&b[f]===undefined))continue;
  const[bI,bP]=scan(b[f]),[nI,nP]=scan(n[f]),up=[],rId=[],add=[],rm=[],ar=allowRem(f);
  nI.forEach((v,id)=>{if(!bI.has(id)||canon(bI.get(id))!==canon(v))up.push(v);});
  if(ar)bI.forEach((_,id)=>{if(!nI.has(id))rId.push(id);});
  nP.forEach((v,t)=>{if(!bP.has(t))add.push(v);});
  if(ar)bP.forEach((v,t)=>{if(!nP.has(t))rm.push(v);});
  const ops={};if(up.length)ops.upsert=up;if(rId.length)ops.remove_ids=rId;if(add.length)ops.add=add;if(rm.length)ops.remove=rm;
  if(ks(ops).length)patch[f]=ops;
 }
 return{patch,mastery_deltas:deltas,hasChanges:Boolean(ks(patch).length||ks(deltas).length)};
}
function applyMergeLocally(base,patch,deltas){
 const out={value_weights:{},judge_scales:{},imperfection_list:[],repair_records:[],self_check_grid:{},...(isObj(base)?base:{})};
 if(isObj(patch)){
  for(const k of["value_weights","desired_value_weights"])if(patch[k])out[k]={...patch[k]};
  for(const k of["judge_scales","self_check_grid","weekly_plan_anchors"])if(isObj(patch[k]))out[k]={...(isObj(out[k])?out[k]:{}),...patch[k]};
  for(const f of ALL_MERGE_LIST_FIELDS){
   const ops=patch[f];if(!isObj(ops))continue;
   const upd=new Map(),remP=new Set(),addP=new Map(),res=[],seen=new Set();
   (ops.upsert||[]).forEach((it)=>{if(isObj(it)&&validId(it.id))upd.set(it.id,stripU(it));});
   (ops.remove_ids||[]).forEach((id)=>{if(validId(id)&&!upd.has(id))upd.set(id,null);});
   (ops.remove||[]).forEach((it)=>remP.add(canon(isObj(it)?stripU(it):it)));
   (ops.add||[]).forEach((it)=>{const c=isObj(it)?stripU(it):it,t=canon(c);if(!remP.has(t)&&!addP.has(t))addP.set(t,c);});
   (isA(out[f])?out[f]:[]).forEach((old)=>{
    if(isObj(old)&&validId(old.id)&&upd.has(old.id)){if(!seen.has(old.id)){seen.add(old.id);const u=upd.get(old.id);if(u)res.push({...old,...u});}return;}
    if(remP.size||addP.size){const t=canon(isObj(old)?stripU(old):old);if(remP.has(t))return;addP.delete(t);}
    res.push(old);
   });
   upd.forEach((v,id)=>{if(!seen.has(id)&&v)res.push(v);});addP.forEach((v)=>res.push(v));out[f]=res;
  }
 }
 if((patch&&patch.workshop_mastery)||deltas){
  const wm=mergeWorkshopMastery(out.workshop_mastery,null);
  if(isObj(patch&&patch.workshop_mastery))for(const wk in patch.workshop_mastery)wm[wk]={...(wm[wk]||{}),...patch.workshop_mastery[wk]};
  if(isObj(deltas))for(const wk in deltas){const rec={...(wm[wk]||{})};for(const mk in deltas[wk]){const v=deltas[wk][mk];if(MASTERY_CNT_RE.test(mk))rec[mk]=nnInt(rec[mk])+nnInt(v);else if(typeof v==="string"&&v.trim())rec[mk]=v.trim().slice(0,64);}wm[wk]=rec;}
  out.workshop_mastery=mergeWorkshopMastery(wm,null);
 }
 return out;
}
const pushQueues=new Map();
function enqueueUserPush(task){const k=scopedStorageKey(SK.cloudState),nx=(pushQueues.get(k)||Promise.resolve()).catch(()=>{}).then(task);pushQueues.set(k,nx);nx.finally(()=>{if(pushQueues.get(k)===nx)pushQueues.delete(k);});return nx;}
function loadCloudSyncMeta(){const dirty=Boolean(rS(SK.cloudDirty,false)),state=rS(SK.cloudState,null),syncedState=rS(SK.cloudSynced,null)||(!dirty?state:null),budgetExceeded=Boolean(rS(SK.cloudBudget,false));return{version:mx(0,Number(rS(SK.cloudVersion,0))||0),dirty,state,syncedState,budgetExceeded,budgetMessage:budgetExceeded?STATE_BUDGET_EXCEEDED_MESSAGE:""};}
function saveCloudSyncMeta(v,st,dirty,ex={}){
 wS(SK.cloudVersion,mx(0,Number(v)||0));if(st&&typeof st==="object")wS(SK.cloudState,st);wS(SK.cloudDirty,Boolean(dirty));
 if(!dirty&&st&&typeof st==="object"){wS(SK.cloudSynced,st);wS(SK.cloudBudget,false);}
 else{if(ex.syncedState&&typeof ex.syncedState==="object")wS(SK.cloudSynced,ex.syncedState);if(ex.budgetExceeded!==undefined)wS(SK.cloudBudget,Boolean(ex.budgetExceeded));}
}
async function pullPerfectionismCloudState(api){
 if(!api||typeof api.getPerfectionismState!=="function")return null;
 const ss=capSess(),meta=loadCloudSyncMeta(),rm=await api.getPerfectionismState();if(!sameSess(ss))return null;
 const rv=mx(0,Number(rm&&rm.version)||0),rs=isObj(rm&&rm.state)?rm.state:{};
 if(meta.dirty&&meta.state){const mg=mergeCloudAndLocalState(rs,meta.state);saveCloudSyncMeta(rv,mg,true,{syncedState:rs});const pu=await pushPerfectionismCloudState(api,mg,{allowRemovals:false}).catch(()=>null);return sameSess(ss)?(pu||{state:mg,version:rv,synced:false}):null;}
 saveCloudSyncMeta(rv,rs,false);return{state:rs,version:rv,synced:true};
}
const errSt=(e)=>Number(e&&(e.status||e.statusCode))||0,isBgt=(e)=>Boolean(e&&(errSt(e)===413||e.code==="state_budget_exceeded"||e.code==="payload_too_large")),isC409=(e)=>Boolean(e&&(e.code==="version_conflict"||(errSt(e)===409&&e.code!=="idempotency_conflict")));
const errLatest=(e)=>(e&&e.details&&e.details.state?e.details:null)||(e&&e.payload&&e.payload.error&&e.payload.error.details&&e.payload.error.details.state?e.payload.error.details:null);
const waitMs=(ms)=>new Promise((r)=>(typeof setTimeout==="function"?setTimeout(r,ms):r()));
async function pushPerfectionismCloudStateInner(api,ns,opts={}){
 const ss=capSess(),meta=loadCloudSyncMeta(),ov=isA(opts&&opts.overrideKeys)?opts.overrideKeys:[],sb=isObj(meta.syncedState)?meta.syncedState:(!meta.dirty&&isObj(meta.state)?meta.state:{}),chg=()=>({state:ns,version:meta.version,synced:false,sessionChanged:true});
 saveCloudSyncMeta(meta.version,ns,true,{syncedState:sb});
 const canM=Boolean(api&&typeof api.mergePerfectionismState==="function"),canP=Boolean(api&&typeof api.savePerfectionismState==="function");
 if(!canM&&!canP)return{state:ns,version:meta.version,synced:false};
 const withRisk=(o,r)=>{if(r&&r.risk_level)o.risk_level=r.risk_level;if(r&&r.safe_response)o.safe_response=r.safe_response;if(r&&r.risk_assessment)o.risk_assessment=r.risk_assessment;return o;};
 const bgtFail=(v,st,b0,error)=>{saveCloudSyncMeta(v,st,true,{syncedState:b0,budgetExceeded:true});return{state:st,version:v,synced:false,budgetExceeded:true,message:STATE_BUDGET_EXCEEDED_MESSAGE,error};};
 const getLt=async(e)=>errLatest(e)||(typeof api.getPerfectionismState==="function"?await api.getPerfectionismState().catch(()=>null):null);
 const runPost=async(st0,v0)=>{
  if(!canP)return{state:st0,version:v0,synced:false};let st=st0,v=v0;
  for(let i=0;i<2;i+=1){
   try{const sv=await api.savePerfectionismState(st,v);if(!sameSess(ss))return chg();const nv=mx(0,Number(sv&&sv.version)||(v+1)),s2=(sv&&sv.state)||st;saveCloudSyncMeta(nv,s2,false);return withRisk({state:s2,version:nv,synced:true,...(i?{merged:true}:{})},sv);}
   catch(error){
    if(!sameSess(ss))return chg();if(isBgt(error))return bgtFail(v,st,sb,error);
    if(i||!isC409(error)){saveCloudSyncMeta(v,st,true,{syncedState:sb});return{state:st,version:v,synced:false,error};}
    const lt=await getLt(error);if(!sameSess(ss))return chg();if(!lt)return{state:st,version:v,synced:false,error};
    v=mx(0,Number(lt.version)||0);st=mergeCloudAndLocalState(lt.state||{},st0,ov);
   }
  }
  return{state:st,version:v,synced:false};
 };
 if(!canM)return runPost(ns,meta.version);
 const allowRem=opts.allowRemovals!==undefined?opts.allowRemovals:new Set(ov),uDiff=diffPerfectionismMerge(sb,ns,{allowRemovals:allowRem,onlyFields:opts.onlyFields});
 if(!uDiff.hasChanges){saveCloudSyncMeta(meta.version,ns,false);return{state:ns,version:meta.version,synced:true};}
 const touched=new Set([...ks(uDiff.patch),...(ks(uDiff.mastery_deltas).length?["workshop_mastery"]:[])]);
 let wB=sb,wV=meta.version;
 for(let r=0;r<=3;r+=1){
  const reb=r?diffPerfectionismMerge(wB,applyMergeLocally(wB,uDiff.patch,uDiff.mastery_deltas),{allowRemovals:true,onlyFields:touched}):uDiff;
  if(!reb.hasChanges){saveCloudSyncMeta(wV,wB,false);return{state:wB,version:wV,synced:true,...(r?{merged:true}:{})};}
  const key=makeId("mp-pf"),body={expected_version:wV,...(ks(reb.patch).length?{patch:reb.patch}:{}),...(ks(reb.mastery_deltas).length?{mastery_deltas:reb.mastery_deltas}:{})};
  let nextR=false;
  for(let b=0;b<3;b+=1){
   try{const rec=await api.mergePerfectionismState(body,key);if(!sameSess(ss))return chg();const ms=applyMergeLocally(wB,reb.patch,reb.mastery_deltas),nv=mx(0,Number(rec&&rec.version)||(wV+1));saveCloudSyncMeta(nv,ms,false);return withRisk({state:ms,version:nv,synced:true,...(r?{merged:true}:{})},rec);}
   catch(error){
    if(!sameSess(ss))return chg();const st=errSt(error),cd=String(error&&error.code||"");
    if(st===503&&cd==="state_busy"){if(b<2){await waitMs(120*(b+1));if(!sameSess(ss))return chg();continue;}return{state:ns,version:wV,synced:false,error};}
    if(isBgt(error))return bgtFail(wV,ns,wB,error);
    if(st===409&&cd==="idempotency_conflict")return{state:ns,version:wV,synced:false,conflict:true,error};
    if(isC409(error)){
     if(r>=3)return{state:ns,version:wV,synced:false,error};
     const lt=await getLt(error);if(!sameSess(ss))return chg();if(!lt)return{state:ns,version:wV,synced:false,error};
     wB=isObj(lt.state)?lt.state:{};wV=mx(0,Number(lt.version)||0);saveCloudSyncMeta(wV,mergeCloudAndLocalState(wB,ns,ov),true,{syncedState:wB});nextR=true;break;
    }
    if(st===404||st===405)return runPost(r?mergeCloudAndLocalState(wB,ns,ov):ns,wV);
    return{state:ns,version:wV,synced:false,error};
   }
  }
  if(!nextR)break;
 }
 return{state:ns,version:wV,synced:false};
}
function pushPerfectionismCloudState(api,ns,opts={}){
 if(!api||(typeof api.mergePerfectionismState!=="function"&&typeof api.savePerfectionismState!=="function")){const m=loadCloudSyncMeta();saveCloudSyncMeta(m.version,ns,true);return Promise.resolve({state:ns,version:m.version,synced:false});}
 return enqueueUserPush(()=>pushPerfectionismCloudStateInner(api,ns,opts));
}
function patchPerfectionismCloudFields(api,pf={},ov=[]){
 return enqueueUserPush(()=>{
  const m=loadCloudSyncMeta(),b=isObj(m.state)?m.state:{},p=isObj(pf)?pf:{},fks=ks(p);
  return pushPerfectionismCloudStateInner(api,{value_weights:b.value_weights||{},judge_scales:b.judge_scales||{},imperfection_list:isA(b.imperfection_list)?b.imperfection_list:[],repair_records:isA(b.repair_records)?b.repair_records:[],self_check_grid:b.self_check_grid||{},...b,...p},{overrideKeys:ov,onlyFields:new Set(fks),allowRemovals:new Set([...(isA(ov)?ov:[]),...fks])});
 });
}
const INTERNAL_CODE_RE=/(?:CL|K)-\d+/i,VALID_CLUSTER_RE=/^CL-0[1-7]$/,VALID_TRIAGE_WS=new Set(["rule","phrases","bedtime","repair","referee","up","experiment","pie","compare","handoff","error_layers"]);
function normCustomScene(e,fb){const o=typeof e==="string"?{label:e}:(e&&typeof e==="object"?e:null);if(!o)return null;const raw=String(o.label!==undefined?o.label:(o.name||"")).trim().replace(/\s+/g," ");if(!raw||INTERNAL_CODE_RE.test(raw))return null;const label=raw.slice(0,40).trim();if(!label||INTERNAL_CODE_RE.test(label))return null;const cid=String(o.cluster_id||o.clusterId||"").trim();return{id:String(o.id||fb||makeId("cs")),label,cluster_id:VALID_CLUSTER_RE.test(cid)?cid:"CL-07"};}
function dedupeCustomScenes(raw,pfx){const seen=new Set(),out=[];(isA(raw)?raw:[]).forEach((r,i)=>{const it=normCustomScene(r,`${pfx}-${i}`);if(!it)return;const k=it.label.toLowerCase();if(!seen.has(k)){seen.add(k);out.push(it);}});return out.slice(0,12);}
const loadCustomScenes=()=>dedupeCustomScenes(rS(SK.customScenes,[]),"cs");
function saveCustomScene(e){const it=normCustomScene(e,"");if(!it)return null;const k=it.label.toLowerCase(),n=[it,...loadCustomScenes().filter((r)=>r.label.toLowerCase()!==k)].slice(0,12);wS(SK.customScenes,n);return n;}
const replaceCustomScenes=(raw)=>{const n=dedupeCustomScenes(raw,"cs-c");wS(SK.customScenes,n);return n;};
function resolveTriageWorkshopUrl(rec,sid){
 if(!rec||typeof rec!=="object")return"";const w=String(rec.workshop||"").trim(),sm=String(rec.sub_mode||"").trim();
 const mp=w==="prevention"&&sm==="comparison"?"compare":(w==="prevention"&&sm==="handoff"?"handoff":(w==="rule"&&sm==="error"?"error_layers":w));
 return VALID_TRIAGE_WS.has(mp)?`/subpackages/workshops/pages/workshop-hub/index?workshop=${encodeURIComponent(mp)}&stage=${encodeURIComponent(getChildStageProfile(sid).id)}`:"";
}
const GUEST_LIST_KEYS=[["practiceLogs",200],["pieSnapshots",200],["refereeRewrites",200],["coolDownNotes",200],["ruleRewrites",200],["bedtimeClosures",200],["tonightPhrases",200],["customSwapCards",200],["savedKnowledgeCardIds",200],["readKnowledgeCardIds",200],["ifThenAnchors",50],["effectivePhrases",200],["preventionNotes",200],["repairRecords",200],["selfCheckHistory",200],["customScenes",12]];
const rmStore=(k)=>{if(typeof wx!=="undefined"&&typeof wx.removeStorageSync==="function")try{wx.removeStorageSync(k);}catch(e){}};
function hasGuestPerfectionismData(){
 if(!hasWx())return false;
 if(GUEST_LIST_KEYS.some(([k])=>{const v=rRaw(`${SK[k]}:guest`,null);return isA(v)&&v.length;}))return true;
 return["workshopMastery","cloudState"].some((k)=>{const v=rRaw(`${SK[k]}:guest`,null);return Boolean(v&&typeof v==="object"&&ks(v).length);});
}
function migrateGuestPerfectionismState(uidIn,api){
 const uid=String(uidIn||curUid()||"").trim();if(!uid||!hasWx())return{migrated:false,migratedKeys:[]};
 const uK=(k)=>`${SK[k]}:user:${uid}`,gK=(k)=>`${SK[k]}:guest`,mk=[];
 GUEST_LIST_KEYS.forEach(([k,lim])=>{const gv=rRaw(gK(k),null);if(isA(gv)&&gv.length){const uv=rRaw(uK(k),[]),b=isA(uv)?uv:[];wRaw(uK(k),k==="customScenes"?dedupeCustomScenes([...gv,...b],"cs"):(k.endsWith("CardIds")?sanitizeCardIdList([...gv,...b]):mergeIdList(b,gv,lim)));mk.push(k);}rmStore(gK(k));});
 const gW=rRaw(gK("workshopMastery"),null);if(gW&&typeof gW==="object"&&ks(gW).length){wRaw(uK("workshopMastery"),mergeWorkshopMastery(rRaw(uK("workshopMastery"),{}),gW));mk.push("workshopMastery");}rmStore(gK("workshopMastery"));
 ["selfCheck","latestThought","childStage"].forEach((k)=>{const gv=rRaw(gK(k),null),uv=rRaw(uK(k),null);if(gv&&(!uv||(k==="childStage"&&uv==="all"))){wRaw(uK(k),gv);mk.push(k);}rmStore(gK(k));});
 const gS=rRaw(gK("cloudState"),null),hG=Boolean(gS&&typeof gS==="object"&&ks(gS).length);
 if(hG||mk.length){wRaw(uK("cloudState"),mergeCloudAndLocalState(rRaw(uK("cloudState"),null)||{},gS||{}));wRaw(uK("cloudDirty"),true);if(hG)mk.push("cloudState");}
 ["cloudState","cloudDirty","cloudVersion","cloudSynced","cloudBudget"].forEach((k)=>rmStore(gK(k)));
 if(mk.length&&api&&(typeof api.mergePerfectionismState==="function"||typeof api.savePerfectionismState==="function")&&typeof api.getPerfectionismState==="function")pullPerfectionismCloudState(api).catch(()=>null);
 return{migrated:mk.length>0,migratedKeys:mk};
}
module.exports = {
 STATE_BUDGET_EXCEEDED_MESSAGE, diffPerfectionismMerge, applyMergeLocally,
 scopedStorageKey, PENDING_CLINICAL_BANNER_TEXT, SELF_CHECK_GRID_META, SELF_CHECK_TILES,
 CHILD_STAGE_OPTIONS, CHILD_STAGE_PROFILES, getChildStageProfile, loadChildStage, saveChildStage,
 loadCustomScenes, saveCustomScene, replaceCustomScenes, resolveTriageWorkshopUrl,
 getMiniProgramEnvVersion, getPerfectionismTopicReleaseState, canShowPendingClinicalContent,
 isPerfectionismCard, isPendingClinicalCard, FEATURED_CARDS_FALLBACK,
 MICRO_EXPERIMENT_OPTIONS, SAFE_EXPERIMENT_OPTIONS, CUSTOM_SAFE_EXPERIMENT_ID, PIE_PRESET_ROLES, PIE_SLICE_COLORS,
 PIE_INITIAL_NOW, PIE_INITIAL_EASE, PIE_MIN_SLICE_PCT, BODY_TENSION_OPTIONS, GROUNDING_STEPS, WORKSHOP_GUIDES,
 normalizePieSlices, updatePieSlicePercent, mergePieSlices, computePieBoundaries,
 hitTestPieBoundary, dragPieBoundary, describePieBalance, buildCloudStatePayload, mergeCloudAndLocalState,
 loadCloudSyncMeta, pullPerfectionismCloudState, pushPerfectionismCloudState, patchPerfectionismCloudFields,
 hasGuestPerfectionismData, migrateGuestPerfectionismState,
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
