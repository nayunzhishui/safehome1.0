// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 完整 10 套循证工坊三阶（入门 / 深化 / 沉淀）纯函数数据、4 能力筛选、学段适配、汇总与安全守卫。
// 严格对齐小程序 workshopSeriesEngine.js / workshopExtensionEngine.js / perfectionismWorkshops.js 单源文案与守卫。

import type { PhraseSceneMeta, PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import type { DiaryRecord } from "../../services/domains/parentCompanionApi";
import type {
  BedtimeClosureRecord,
  CoolDownNoteRecord,
  EffectivePhraseRecord,
  ExperimentRecord,
  IfThenAnchorRecord,
  PreventionNoteRecord,
  RefereeRewriteRecord,
  RepairRecord,
  RuleRewriteRecord,
  WorkshopMasteryMap,
  WorkshopMasteryTierKey,
} from "./perfectionismCloudSync";
import { normalizePhraseText } from "./perfectionismCloudSync";
import { PIE_SLICE_PALETTE, type PieSlice, type PieSnapshot } from "./ValuePieWorkshop";

export type WorkshopTierKey = WorkshopMasteryTierKey;
export type CapabilityFilterKey = "all" | "steady" | "thought" | "loosen" | "repair";
export type ChildStageId = "all" | "preschool" | "primary" | "teen";
export type CoreWorkshopKey = "pie" | "referee" | "experiment" | "up" | "phrases";
export type ExtensionWorkshopKey = "rule" | "bedtime" | "compare" | "handoff" | "repair";
export type FullWorkshopKey = CoreWorkshopKey | ExtensionWorkshopKey;
export type RuleSubMode = "guide" | "error";

export interface TierOption {
  key: WorkshopTierKey;
  label: string;
}

export const TIER_OPTIONS: readonly TierOption[] = [
  { key: "l1", label: "入门" },
  { key: "l2", label: "深化" },
  { key: "l3", label: "沉淀" },
];

export interface CapabilityFilterOption {
  key: CapabilityFilterKey;
  label: string;
}

export const CAPABILITY_FILTERS: readonly CapabilityFilterOption[] = [
  { key: "all", label: "全部" },
  { key: "steady", label: "稳住" },
  { key: "thought", label: "念头" },
  { key: "loosen", label: "松动" },
  { key: "repair", label: "修复" },
];

export interface ChildStageOption {
  id: ChildStageId;
  shortLabel: string;
  label: string;
  ageRange: string;
}

export const CHILD_STAGE_OPTIONS: readonly ChildStageOption[] = [
  { id: "all", shortLabel: "通用", label: "通用养育", ageRange: "全年龄段" },
  { id: "preschool", shortLabel: "学龄前", label: "学龄前 0–6 岁", ageRange: "0–6 岁" },
  { id: "primary", shortLabel: "小学", label: "小学阶段", ageRange: "小学" },
  { id: "teen", shortLabel: "初高中", label: "初高中青春期", ageRange: "初高中" },
];

export const CHILD_STAGE_STORAGE_KEY = "safehome:perfectionismChildStage";

export const DK09_OFFICIAL_HOTLINES: readonly { name: string; number: string; note: string }[] = [
  { name: "全国心理援助热线", number: "12356", note: "情绪困扰与心理支持" },
  { name: "医疗急救", number: "120", note: "紧急身体或自伤风险" },
  { name: "报警求助", number: "110", note: "人身安全或冲突险情" },
  { name: "妇联维权热线", number: "12338", note: "家庭暴力与权益支持" },
];

export interface WorkshopRelatedCard {
  cardId: string;
  title: string;
}

export interface FullWorkshopMeta {
  key: FullWorkshopKey;
  shortLabel: string;
  title: string;
  duration: number;
  capability: Exclude<CapabilityFilterKey, "all">;
  toneCue: string;
  scene: string;
  guideTitle: string;
  steps: string[];
  vagueExample: string;
  concreteExample: string;
  writeInstruction: string;
  emptyHistoryCopy: string;
  relatedCards: WorkshopRelatedCard[];
  explainerId: string;
  explainerLabel: string;
}

export const ALL_WORKSHOPS: readonly FullWorkshopMeta[] = [
  {
    key: "pie",
    shortLabel: "饼图",
    title: "自我价值饼图",
    duration: 4,
    capability: "loosen",
    toneCue: "平稳复盘",
    scene: "养育完美主义",
    guideTitle: "自我价值饼图：看看日常角色占比",
    steps: [
      "在「现在的分配」里向外拖动任意扇区拉出观察，或拖动边缘圆点与滑块调节占比（总和自动保持 100%）。",
      "留意每一块目前在圆盘里占了多少空间，以及拉出不同角色时心里的直观感受。",
      "切到「想松动一点」，从你当前的分配出发微调比例，或到「深化」定一件 15 分钟非育儿微预算。",
    ],
    vagueExample: "我整天围着家里转，好累。",
    concreteExample:
      "刚才拉出「养育与陪伴」那块，发现平时绝大部分心思都放在这儿，孩子一顶嘴我整个人就慌；我想把「独处喘息」切出一小块。",
    writeInstruction: "在右侧写下 1–2 句：拉出某块或切开新块时你注意到了什么？今晚想先给哪一小块留 5 分钟？",
    emptyHistoryCopy: "保存第一张饼图快照后，你每次的角色分配与观察都会留在这里，方便跨日期对照松动变化。",
    relatedCards: [
      { cardId: "pp_value_basket", title: "别把全部自我价值都押在育儿一个篮子里" },
      { cardId: "pp_grid_checkin", title: "用九宫格只圈出今天最紧绷的一两格" },
    ],
    explainerId: "T-04",
    explainerLabel: "价值饼图与微瑕小事示范",
  },
  {
    key: "referee",
    shortLabel: "裁判",
    title: "内在裁判调音台",
    duration: 3,
    capability: "thought",
    toneCue: "自责发紧",
    scene: "自责内疚",
    guideTitle: "内在裁判调音台：三步调小苛责音量",
    steps: [
      "先把刚才脑子里责备自己的原话放进卡片，移进「屋角收音机」拉开一点距离。",
      "用推子把音量慢慢调到 3 格附近，可切到「深化」听懂它背后的保护初衷（担心、谢谢、温和决定）。",
      "选一句或在右侧改写一句更贴近事实的友善回应，不必说大话，只说此刻站得住脚的话。",
    ],
    vagueExample: "我今天又没做好，很烦。",
    concreteExample:
      "九点半盯数学题没忍住声音大了，脑子里脱口骂“你真没耐心”。移到外面并拧到 3 格后，我想告诉自己：我只是太累了。",
    writeInstruction: "在右侧微调那句给自己的友善回应，写完即可保存并获取即时回应。",
    emptyHistoryCopy: "把苛责声调低并保存回应后，最近 5 次改写记录会留在这里，沉淀页还会统计高频主题。",
    relatedCards: [
      { cardId: "pp_inner_referee", title: "给耳边的「育儿裁判」拧低音量" },
      { cardId: "pp_error_three_layers", title: "把育儿小失误拆成三层拿掉自责定罪" },
    ],
    explainerId: "SA-10",
    explainerLabel: "完美主义高标准与不一致感",
  },
  {
    key: "experiment",
    shortLabel: "实验",
    title: "微瑕实验对照尺",
    duration: 4,
    capability: "loosen",
    toneCue: "松动高标准",
    scene: "养育完美主义",
    guideTitle: "微瑕实验对照尺：安全对照担心与实际",
    steps: [
      "自己写一件或从安全低后果清单挑 1 件留一点小瑕疵、也不会伤害安全或承诺的日常小事。",
      "标记事前「有多担心会出事」0–10，也可到「深化」按学段挑轻度或中度实验阶梯。",
      "做完后（或回想最近一次类似小事），标记事后实际刻度并补写「实际发生了什么」，在「沉淀」回看现实证据本。",
    ],
    vagueExample: "担心不好，后来还行。",
    concreteExample:
      "选了“客厅留一点乱”，本来担心家人会抱怨家里乱糟糟（担心 7）；实际大家吃完饭聊了会儿天，根本没人提客厅的事（实际 1）。",
    writeInstruction: "在右侧填完「担心会发生」和「实际发生了」两行，保存后即可回看事前与事后落差。",
    emptyHistoryCopy: "保存微瑕小实验后，每次「事前担心 vs 实际发生」的真实落差都会留在这里，可随时点开补记事后结果。",
    relatedCards: [
      { cardId: "pp_safe_micro_experiment", title: "挑一件绝对安全的小事做微瑕实验" },
      { cardId: "pp_rule_to_guide", title: "把「必须做到满分」改成灵活指南" },
    ],
    explainerId: "T-04",
    explainerLabel: "价值饼图与微瑕小事示范",
  },
  {
    key: "up",
    shortLabel: "降温",
    title: "先降温，再对自己说",
    duration: 3,
    capability: "steady",
    toneCue: "先给身体降温",
    scene: "情绪失控",
    guideTitle: "先降温再书写：身体稳住后再安慰自己",
    steps: [
      "先拉情绪温度滑轨（8 分及以上先停在 1 分钟着陆暂停卡），再在人体轮廓上点出紧绷部位。",
      "跟着呼吸引导做 30 秒吸 4 秒 / 呼 6 秒，让胸口和肩膀先松下来一点。",
      "把对好朋友的温和翻转给自己；平稳时可到「深化」写早 10 秒身体刹车信号卡，在「沉淀」置顶个人安抚语录。",
    ],
    vagueExample: "今天很焦虑，希望自己放松一点。",
    concreteExample:
      "刚才温度 8 分、胸口发紧，先停在着陆卡缓下来。对好朋友我会说“你已经撑了一整天了”，翻到背面我也想这样告诉自己。",
    writeInstruction: "完成左侧降温与三步书写后，在右侧保存即可同步留档并获取即时回应。",
    emptyHistoryCopy: "保存一次降温与自我关怀三句话后，最近 5 条记录会留在这里，提醒自己曾经稳住过。",
    relatedCards: [
      { cardId: "pp_conflict_repair_3step", title: "发火降温后三句话温和修复不求孩子哄" },
      { cardId: "pp_six_part_slice", title: "降温后把一次失控切成六小格复盘" },
    ],
    explainerId: "T-03",
    explainerLabel: "自我关怀双步书写示范",
  },
  {
    key: "phrases",
    shortLabel: "翻卡",
    title: "气话换法翻卡",
    duration: 3,
    capability: "repair",
    toneCue: "换句顺口话",
    scene: "亲子沟通",
    guideTitle: "气话换法翻卡：先停三秒换一句顺口的话",
    steps: [
      "按家庭场景筛选最近最容易卡壳的一组话，点击卡片翻看正面急躁版与背面稳住重说版。",
      "切到「深化」可一键从近期日记带入原话自建双面卡，并速查各场景 3 秒接话指南。",
      "次日回到「沉淀」把真正顺手的话标为「管用」，慢慢攒成你家自己的高顺手话术本。",
    ],
    vagueExample: "以后要好好说话。",
    concreteExample:
      "今晚孩子磨蹭时，我想把“磨磨蹭蹭干什么呢”换成“我看你现在有点累，先写前两题休息五分钟好吗”。",
    writeInstruction: "翻完卡片后，可以在右侧记一句你今晚最想试的场景与那句话。",
    emptyHistoryCopy: "在左侧写一张专属气话翻卡后，你定制的最近 5 张翻卡会留在这里。",
    relatedCards: [
      { cardId: "pp_rule_to_guide", title: "把「必须做到满分」改成灵活指南" },
      { cardId: "pp_error_three_layers", title: "把育儿小失误拆成三层拿掉自责定罪" },
    ],
    explainerId: "SA-10",
    explainerLabel: "完美主义高标准与不一致感",
  },
  {
    key: "rule",
    shortLabel: "规则松动",
    title: "规则松动与三层拆解",
    duration: 4,
    capability: "loosen",
    toneCue: "死规条改指南",
    scene: "养育完美主义",
    guideTitle: "规则松动与三层拆解：留住初衷，拿掉死规条",
    steps: [
      "写下或点选一条日常非安全类的死规条，认出其中的绝对词并补上一条疲惫例外余地。",
      "若是刚出了一点日常小疏漏，可切到「失误三层拆解」，把客观小事、现实负荷与多余自我定罪分开。",
      "在「深化」完善四场景疲惫例外库，在「沉淀」一键复制属于你家的弹性家规页。",
    ],
    vagueExample: "我总是做不好，规矩总破功。",
    concreteExample:
      "原规条“每天作业必须盯到全对工整”；留住用心初衷，改写为“平时精力够时尽量陪完，今晚电量见底允许留一两道明早再看”。",
    writeInstruction: "保存后可同步记到右侧记录，也支持直接一键复制到家庭备忘。",
    emptyHistoryCopy: "保存第一条「必须改为指南」、失误三层拆解或疲惫例外后，最近 5 条会留在这里。",
    relatedCards: [
      { cardId: "pp_rule_to_guide", title: "把「必须做到满分」改成灵活指南" },
      { cardId: "pp_error_three_layers", title: "把育儿小失误拆成三层拿掉自责定罪" },
    ],
    explainerId: "SA-10",
    explainerLabel: "把死规条松动成灵活指南",
  },
  {
    key: "bedtime",
    shortLabel: "合上今天",
    title: "睡前 90 秒合上今天",
    duration: 2,
    capability: "steady",
    toneCue: "今晚不审案",
    scene: "睡前自责",
    guideTitle: "睡前 90 秒合上今天：暂存小事，留住稳妥",
    steps: [
      "挑一件今晚在脑子里反复回放的小事，放进明早抽屉，告诉自己今晚先不审案。",
      "留住今天做稳的一件普通小事，不让一次小插曲一票否决整整一天。",
      "可选做 30 秒慢呼气；次日早晨到「深化」三态轻回看，在「沉淀」翻看做稳小事摘录墙。",
    ],
    vagueExample: "今晚又没做好，睡不着。",
    concreteExample:
      "晚上催作业拔高了声音，先放进明早 8:00 抽屉；今天按时把晚饭端上桌也算稳稳接住了一件小事。",
    writeInstruction: "单手点选或写一句短话就行，90 秒把今天温和合上。",
    emptyHistoryCopy: "完成一次「合上今天」后，你的明早抽屉与做稳小事会留在这里，次日还能回看。",
    relatedCards: [
      { cardId: "pp_inner_referee", title: "给耳边的「育儿裁判」拧低音量" },
      { cardId: "pp_conflict_repair_3step", title: "发火降温后三句话温和修复不求孩子哄" },
    ],
    explainerId: "T-03",
    explainerLabel: "睡前温和收尾与自我关怀",
  },
  {
    key: "compare",
    shortLabel: "断比较",
    title: "刷群 60 秒降温断比较",
    duration: 3,
    capability: "thought",
    toneCue: "先扣屏降温",
    scene: "同龄比较焦虑",
    guideTitle: "刷群 60 秒降温断比较：分清硬通知与高光展示",
    steps: [
      "先选触发源并标记此刻心慌温度（8 分及以上直接切到 1 分钟着陆暂停，绝不硬撑）。",
      "跟着 60 秒扣屏呼吸引导先松下来（随时可提前跳过），再读一句现实切片核对句。",
      "按分层消息降噪保留学校硬通知、屏蔽闲聊攀比，在「深化」定看群边界，在「沉淀」补记降温后分值对照落差。",
    ],
    vagueExample: "刷完班群好焦虑，觉得自家娃落后了。",
    concreteExample:
      "看到家长群晒加练心慌到 7 分，先扣屏缓了一分钟，提醒自己那只是别人剪裁的高光，把闲聊静音只留老师通知。",
    writeInstruction: "记下刚才让你发慌的触发源与今晚退回自家的一小步。",
    emptyHistoryCopy: "记下一次 60 秒降温断比较后，最近 5 条与心慌落差对照会留在这里。",
    relatedCards: [
      { cardId: "pp_comparison_cooldown", title: "刷班群和育儿帖心慌时60秒降温断比较" },
      { cardId: "pp_inner_referee", title: "给耳边的「育儿裁判」拧低音量" },
    ],
    explainerId: "SA-10",
    explainerLabel: "停下横向比较与焦虑自责",
  },
  {
    key: "handoff",
    shortLabel: "放手分工",
    title: "低风险放手分工小约定",
    duration: 5,
    capability: "loosen",
    toneCue: "单人私密放手",
    scene: "家庭分工压力",
    guideTitle: "低风险放手分工小约定：只守一条底线，容许不同做法",
    steps: [
      "先确认家庭沟通安全、无暴力或胁迫担忧（若有安全担忧，请直接前往安全支持）。",
      "单人私密挑一件不涉安全的低风险小事（暂无人可交接时，可直接选将非必需家务延到明天），只定 1 条底线并锁定自己的 15–30 分钟喘息事。",
      "事后在「深化」做三态轻复盘（绝不给家人打分），在「沉淀」留存家庭分工弹性小册。",
    ],
    vagueExample: "家里事全是我做，没人帮忙。",
    concreteExample:
      "今晚把孩子洗漱整包交由伴侣负责，只定九点半前上床一条底线，其余做法不中途返工，我关上门喝杯热茶歇二十分钟。",
    writeInstruction: "这项练习完全单人私密、绝不推送他人，也不给伴侣或家人打分。",
    emptyHistoryCopy: "保存第一条低风险放手分工或自我降级约定后，最近 5 条记录会留在这里。",
    relatedCards: [
      { cardId: "pp_low_risk_handoff", title: "挑一件低风险小事做放手分工小约定" },
      { cardId: "pp_safe_micro_experiment", title: "挑一件绝对安全的小事做微瑕实验" },
    ],
    explainerId: "T-04",
    explainerLabel: "只守一条底线的低风险放手",
  },
  {
    key: "repair",
    shortLabel: "温和修复",
    title: "失控后 3 步去羞耻修复",
    duration: 4,
    capability: "repair",
    toneCue: "先确认已降温",
    scene: "冲突后修复",
    guideTitle: "失控后 3 步去羞耻修复：先降温到 7 分以下，再温和补一句",
    steps: [
      "先标记此刻紧绷温度：8 分及以上只做 1 分钟着陆降温，绝不硬写修复话术。",
      "降到 7 分及以下后，用三步话术（认自己急了、说清不是孩子不好、定轻量下一步），守住不求孩子哄家长与不翻旧账两条红线。",
      "在「深化」一键存入今晚试一句或前往六步拆解日记，在「沉淀」轻勾选回暖标签（不打分）。",
    ],
    vagueExample: "刚才吼完孩子很内疚，不知道怎么道歉。",
    concreteExample:
      "温度降到 5 分后，准备对孩子说：刚才我语气太冲是我太急了，不是你不好；下次我要急起来先去喝口水停三分钟。",
    writeInstruction: "只有在确认情绪已降到 7 分及以下时，才保存这句温和修复话术。",
    emptyHistoryCopy: "降温后保存第一句三步温和修复，最近 5 条记录和回暖标签会留在这里。",
    relatedCards: [
      { cardId: "pp_conflict_repair_3step", title: "发火降温后三句话温和修复不求孩子哄" },
      { cardId: "pp_six_part_slice", title: "降温后把一次失控切成六小格复盘" },
    ],
    explainerId: "T-03",
    explainerLabel: "降温后三步温和修复示范",
  },
];

const ALL_WORKSHOP_KEY_SET = new Set<string>(ALL_WORKSHOPS.map((item) => item.key));

export const CORE_WORKSHOP_KEY_SET = new Set<CoreWorkshopKey>([
  "pie",
  "referee",
  "experiment",
  "up",
  "phrases",
]);

export const WORKSHOP_ALIASES: Record<string, FullWorkshopKey> = {
  pie: "pie",
  referee: "referee",
  experiment: "experiment",
  up: "up",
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

export function isCoreWorkshopKey(key: FullWorkshopKey): key is CoreWorkshopKey {
  return CORE_WORKSHOP_KEY_SET.has(key as CoreWorkshopKey);
}

export function normalizeTierKey(raw?: string | null): WorkshopTierKey {
  const k = String(raw || "l1").trim().toLowerCase();
  if (k === "l2" || k === "2" || k === "深化") return "l2";
  if (k === "l3" || k === "3" || k === "沉淀") return "l3";
  return "l1";
}

export function normalizeChildStage(raw?: string | null): ChildStageId {
  const k = String(raw || "all").trim().toLowerCase();
  if (k === "preschool" || k === "primary" || k === "teen") return k;
  return "all";
}

export function loadSavedChildStage(): ChildStageId {
  if (typeof window === "undefined") return "all";
  try {
    return normalizeChildStage(window.localStorage.getItem(CHILD_STAGE_STORAGE_KEY));
  } catch {
    return "all";
  }
}

export function saveChildStageLocal(stage: ChildStageId): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CHILD_STAGE_STORAGE_KEY, normalizeChildStage(stage));
  } catch {
    // Ignore storage quota errors
  }
}

export function resolveFullWorkshopRoute(rawWorkshop?: string | null): {
  workshop: FullWorkshopKey;
  ruleSubMode: RuleSubMode;
} {
  const raw = String(rawWorkshop || "").trim().toLowerCase();
  if (!raw) {
    return { workshop: "pie", ruleSubMode: "guide" };
  }
  const mapped =
    WORKSHOP_ALIASES[raw] || (ALL_WORKSHOP_KEY_SET.has(raw) ? (raw as FullWorkshopKey) : "pie");
  return {
    workshop: mapped,
    ruleSubMode: raw === "error_layers" ? "error" : "guide",
  };
}

export function getFullWorkshopMeta(key: FullWorkshopKey): FullWorkshopMeta {
  return ALL_WORKSHOPS.find((item) => item.key === key) || ALL_WORKSHOPS[0];
}

export function filterWorkshopsByCapability(capabilityKey: CapabilityFilterKey): FullWorkshopMeta[] {
  if (!capabilityKey || capabilityKey === "all") return [...ALL_WORKSHOPS];
  return ALL_WORKSHOPS.filter((item) => item.capability === capabilityKey);
}

export interface MasterySummaryView {
  total: number;
  l1: number;
  l2: number;
  l3: number;
  lastAt: string;
  badgeText: string;
  detailText: string;
}

function toSafeCount(val: unknown): number {
  if (typeof val === "boolean" || val === null || val === undefined || val === "") return 0;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function formatMasterySummary(
  map: WorkshopMasteryMap | null | undefined,
  workshopKey: FullWorkshopKey,
): MasterySummaryView {
  const entry = (map && map[workshopKey]) || {};
  const l1 = toSafeCount(entry.l1);
  const l2 = toSafeCount(entry.l2);
  const l3 = toSafeCount(entry.l3);
  const total = Math.max(toSafeCount(entry.count), l1 + l2 + l3);
  const parts: string[] = [];
  if (l1 > 0) parts.push(`入门 ${l1} 次`);
  if (l2 > 0) parts.push(`深化 ${l2} 次`);
  if (l3 > 0) parts.push(`沉淀 ${l3} 次`);
  return {
    total,
    l1,
    l2,
    l3,
    lastAt: String(entry.last_at || entry.last_used_at || ""),
    badgeText: total > 0 ? `已记 ${total} 次` : "轻起步",
    detailText: parts.length ? parts.join(" / ") : "入门、深化与沉淀均可随时自由切换",
  };
}

/** 将 ISO 时间戳格式化为本地 MM-DD HH:mm，同时兼容旧版短日期字符串。 */
export function formatDisplayTimestamp(raw?: string | null): string {
  const clean = String(raw || "").trim();
  if (!clean) return "已保存";
  if (/^\d{4}-\d{2}-\d{2}T/.test(clean)) {
    const parsed = new Date(clean);
    if (Number.isFinite(parsed.getTime())) {
      const mm = String(parsed.getMonth() + 1).padStart(2, "0");
      const dd = String(parsed.getDate()).padStart(2, "0");
      const hh = String(parsed.getHours()).padStart(2, "0");
      const min = String(parsed.getMinutes()).padStart(2, "0");
      return `${mm}-${dd} ${hh}:${min}`;
    }
  }
  if (clean.length >= 16 && /^\d{4}[-/]/.test(clean)) {
    return clean.slice(5, 16);
  }
  return clean.slice(0, 16);
}

export function parseOptionalTemp(value: unknown): number | null {
  if (value === undefined || value === null || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : null;
}

/* ==================== 工坊 1：自我价值饼图 深化与沉淀 ==================== */

const PIE_MICRO_BUDGET_PRESETS: Record<string, readonly string[]> = {
  rest: [
    "泡一杯热茶安静坐满 15 分钟，不看消息也不催人",
    "躺平听一首舒缓纯音乐，让肩颈彻底放下来",
    "提前 15 分钟洗漱泡脚，把灯调暗休息",
  ],
  alone: [
    "去楼下慢走 15 分钟，只看树影和风",
    "关上门独处 15 分钟，随手翻几页喜欢的杂书",
    "找一个安静角落涂鸦或写几行和带娃无关的随笔",
  ],
  work: [
    "专注做完一件只属于自己节奏的小事务，不频繁切屏",
    "花 15 分钟读一篇自己感兴趣的专业文章",
  ],
  friend: [
    "给许久没聊的好朋友发一条轻松语音，不聊孩子",
    "约朋友下周喝杯咖啡，先敲定一个半小时空档",
  ],
  hobby: [
    "听两首自己喜欢的歌或看一集轻松短片",
    "摆弄花草、烘焙或做一件纯粹取悦自己的小事",
  ],
  default: [
    "留出完整 15 分钟做一件只为了自己舒服的小事",
    "泡杯热饮放空 15 分钟，把手机静音放一旁",
  ],
};

export const PIE_MICRO_BUDGET_DAYS: readonly string[] = [
  "今晚睡前",
  "明早出门前",
  "明天午休",
  "本周六下午",
  "本周日早晨",
];

function isParentingRoleSlice(slice: PieSlice | null | undefined): boolean {
  if (!slice) return false;
  if (slice.id === "mother") return true;
  return /养育|育儿|陪娃|妈妈|父母角色/.test(String(slice.label || ""));
}

export interface NonParentingCandidate {
  id: string;
  label: string;
  pct: number;
  delta: number;
  deltaLabel: string;
}

export function extractNonParentingCandidates(
  nowSlices: PieSlice[],
  easeSlices: PieSlice[],
  easeEdited: boolean,
): NonParentingCandidate[] {
  const source = easeEdited && easeSlices.length > 0 ? easeSlices : nowSlices;
  const nowMap: Record<string, number> = {};
  for (const s of nowSlices) {
    nowMap[s.label] = s.pct;
  }
  const candidates = source
    .filter((s) => !isParentingRoleSlice(s))
    .map((s) => {
      const prevPct = nowMap[s.label] || 0;
      const delta = s.pct - prevPct;
      return {
        id: s.id,
        label: s.label,
        pct: s.pct,
        delta,
        deltaLabel:
          easeEdited && delta > 0
            ? `调大 +${delta}%`
            : easeEdited && prevPct === 0
              ? `新切出 ${s.pct}%`
              : `当前 ${s.pct}%`,
      };
    })
    .sort((a, b) => b.delta - a.delta || b.pct - a.pct);

  if (candidates.length > 0) return candidates;
  return [{ id: "rest-default", label: "身体与休息", pct: 15, delta: 0, deltaLabel: "推荐起点" }];
}

export function getMicroBudgetSuggestionsForRole(roleLabel: string): string[] {
  const label = String(roleLabel || "");
  if (/身体|休息|睡/.test(label)) return [...PIE_MICRO_BUDGET_PRESETS.rest];
  if (/独处|喘息/.test(label)) return [...PIE_MICRO_BUDGET_PRESETS.alone];
  if (/职场|工作|专业|学习/.test(label)) return [...PIE_MICRO_BUDGET_PRESETS.work];
  if (/朋友|人际|社交|伴侣/.test(label)) return [...PIE_MICRO_BUDGET_PRESETS.friend];
  if (/兴趣|爱好/.test(label)) return [...PIE_MICRO_BUDGET_PRESETS.hobby];
  return [...PIE_MICRO_BUDGET_PRESETS.default];
}

export function buildPieMicroBudgetAnchor(input: {
  role: string;
  activity: string;
  dayLabel: string;
}): (Partial<IfThenAnchorRecord> & { trigger: string; action: string }) | null {
  const r = String(input.role || "").trim();
  const a = String(input.activity || "").trim();
  const d = String(input.dayLabel || "本周内").trim();
  if (!r || !a) return null;
  return {
    trigger: `${d}给「${r}」留出 15 分钟`,
    action: a,
    plan_b: "若当天实在抽不出 15 分钟，至少留 3 分钟喝口温水并松开肩膀",
    cadence: d,
    review_status: "",
    source: "pie_l2_budget",
    role: r,
    day_label: d,
  };
}

export interface ParsedPieSliceWeight {
  id: string;
  label: string;
  pct: number;
  color: string;
}

export function parsePieSummaryToWeights(summary: string): ParsedPieSliceWeight[] {
  const text = String(summary || "").trim();
  if (!text) return [];
  const items: ParsedPieSliceWeight[] = [];
  const seen = new Set<string>();
  text.split(/[、,，/｜|]+/).forEach((segment, idx) => {
    const clean = segment.trim();
    const match = clean.match(/^(.+?)\s*(\d+(?:\.\d+)?)\s*%$/);
    if (!match) return;
    const label = match[1].trim();
    const pct = Math.max(0, Math.min(100, Math.round(Number(match[2]) || 0)));
    if (label && !seen.has(label)) {
      seen.add(label);
      items.push({
        id: `snap-${idx}`,
        label,
        pct,
        color: PIE_SLICE_PALETTE[items.length % PIE_SLICE_PALETTE.length],
      });
    }
  });
  return items;
}

export interface PieSnapshotComparisonDelta {
  label: string;
  basePct: number;
  latestPct: number;
  delta: number;
  deltaText: string;
  direction: "up" | "down" | "flat";
}

export interface PieSnapshotComparisonView {
  available: boolean;
  snapshotCount: number;
  snapshots: Array<{
    id: string;
    dateLabel: string;
    modeLabel: string;
    summary: string;
    note: string;
    slices: ParsedPieSliceWeight[];
  }>;
  baseline: {
    id: string;
    dateLabel: string;
    modeLabel: string;
    summary: string;
    note: string;
    slices: ParsedPieSliceWeight[];
  } | null;
  latest: {
    id: string;
    dateLabel: string;
    modeLabel: string;
    summary: string;
    note: string;
    slices: ParsedPieSliceWeight[];
  } | null;
  baseIndex: number;
  latestIndex: number;
  deltas: PieSnapshotComparisonDelta[];
  headline: string;
}

export function buildPieSnapshotComparison(
  snapshots: PieSnapshot[],
  baseIndex?: number | null,
  latestIndex = 0,
): PieSnapshotComparisonView {
  const list = (Array.isArray(snapshots) ? snapshots : [])
    .filter((item) => item && String(item.summary || "").trim())
    .map((item, idx) => ({
      id: String(item.id || `snap-${idx}`),
      dateLabel: formatDisplayTimestamp(item.savedAt),
      modeLabel: String(item.modeLabel || "现在的分配"),
      summary: String(item.summary || "").trim(),
      note: String(item.note || "").trim(),
      slices: parsePieSummaryToWeights(item.summary),
    }))
    .filter((item) => item.slices.length > 0);

  if (list.length < 2) {
    return {
      available: false,
      snapshotCount: list.length,
      snapshots: list,
      baseline: list[0] || null,
      latest: list[0] || null,
      baseIndex: 0,
      latestIndex: 0,
      deltas: [],
      headline:
        list.length === 1
          ? "已留存 1 张价值饼图快照；隔几天再保存一张，这里会自动生成跨期双条对照。"
          : "先在「入门」里保存一张此刻的价值饼图，后续再记一次即可看见松动轨迹。",
    };
  }

  const safeLatestIdx = Math.max(0, Math.min(list.length - 1, Number(latestIndex) || 0));
  const defaultBaseIdx = safeLatestIdx === list.length - 1 ? 0 : list.length - 1;
  let safeBaseIdx =
    baseIndex === undefined || baseIndex === null
      ? defaultBaseIdx
      : Math.max(0, Math.min(list.length - 1, Number(baseIndex)));
  if (safeBaseIdx === safeLatestIdx) {
    safeBaseIdx = safeLatestIdx === 0 ? 1 : 0;
  }

  const baseline = list[safeBaseIdx];
  const latest = list[safeLatestIdx];
  const baseMap: Record<string, number> = {};
  const latestMap: Record<string, number> = {};
  const labels: string[] = [];
  for (const s of baseline.slices) {
    baseMap[s.label] = s.pct;
    if (!labels.includes(s.label)) labels.push(s.label);
  }
  for (const s of latest.slices) {
    latestMap[s.label] = s.pct;
    if (!labels.includes(s.label)) labels.push(s.label);
  }

  const deltas: PieSnapshotComparisonDelta[] = labels.map((label) => {
    const basePct = baseMap[label] || 0;
    const latestPct = latestMap[label] || 0;
    const delta = latestPct - basePct;
    return {
      label,
      basePct,
      latestPct,
      delta,
      deltaText: delta > 0 ? `+${delta}%` : delta < 0 ? `${delta}%` : "持平",
      direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
    };
  });

  const moved = deltas
    .filter((d) => d.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const headline = moved.length
    ? moved
        .slice(0, 2)
        .map((d) => `「${d.label}」${d.basePct}% → ${d.latestPct}%（${d.deltaText}）`)
        .join("，")
    : "这两次快照的角色比例保持稳定，说明眼下排布对你来说相对熟悉。";

  return {
    available: true,
    snapshotCount: list.length,
    snapshots: list,
    baseline,
    latest,
    baseIndex: safeBaseIdx,
    latestIndex: safeLatestIdx,
    deltas,
    headline,
  };
}

/* ==================== 工坊 2：内在裁判调音台 深化与沉淀 ==================== */

export const CFT_WORRY_PRESETS: readonly string[] = [
  "怕孩子以后吃亏或被落下",
  "怕别人觉得我没把家里照顾周全",
  "怕一旦放松整盘秩序就全乱了",
  "怕刚才急躁的语气伤到了孩子",
];

export const CFT_THANK_PRESETS: readonly string[] = [
  "谢谢你一直在替我守着这份用心，我听见你的着急了",
  "我知道你是想帮我提前避坑，不是故意要压垮我",
  "辛苦你每天绷紧神经提醒我，但我现在需要换一种轻一点的方式",
];

export const CFT_DECISION_PRESETS: readonly string[] = [
  "今晚先按七分收尾，让我和孩子都能喘口气",
  "先去喝口温水降半度，等平稳一点再温和跟孩子沟通",
  "把没做完的小事留到明早，今晚先把关系和睡眠护住",
];

export function buildCftProtectiveResponse(input: {
  worry?: string;
  thanks?: string;
  decision?: string;
}): string {
  const w = String(input.worry || "").trim().replace(/[。！？!?]+$/, "");
  const t = String(input.thanks || "").trim().replace(/[。！？!?]+$/, "");
  const d = String(input.decision || "").trim().replace(/[。！？!?]+$/, "");
  if (!w && !t && !d) return "";
  const parts: string[] = [];
  if (w) parts.push(`我听懂你其实是在替我担心：${w}`);
  if (t) parts.push(t);
  if (d) parts.push(`我现在温和决定：${d}`);
  return `${parts.join("。")}。`;
}

const CRITIC_THEME_RULES: readonly { key: string; label: string; re: RegExp }[] = [
  { key: "anger", label: "发火与情绪失控自责", re: /发火|吼|脾气|急|没忍住|语气|凶|大声/ },
  { key: "study", label: "作业与学业进度焦虑", re: /作业|错题|掉队|成绩|考|盯|学习|加练/ },
  { key: "compare", label: "同龄比较与落差心慌", re: /别家|别人|班群|比较|落后|跟不上/ },
  { key: "chores", label: "家务与面面俱到压力", re: /家务|晚饭|屋子|安排|顾全|白忙|妥当/ },
  { key: "worth", label: "自我否定与“不合格”标签", re: /合格|称职|不好|长进|搞砸|失败|差劲/ },
  { key: "time", label: "时间与作息紧绷", re: /晚|睡|磨蹭|拖|半小时|来不及|几点/ },
];

export interface CriticThemesSummary {
  totalCount: number;
  avgVolume: number;
  lowVolumeCount: number;
  themes: Array<{ key: string; label: string; count: number; sampleQuote: string }>;
  insightText: string;
}

export function summarizeRecurringCriticThemes(rewrites: RefereeRewriteRecord[]): CriticThemesSummary {
  const list = (Array.isArray(rewrites) ? rewrites : []).filter(
    (item) => item && (String(item.quote || "").trim() || String(item.reply || "").trim()),
  );
  if (!list.length) {
    return {
      totalCount: 0,
      avgVolume: 0,
      lowVolumeCount: 0,
      themes: [],
      insightText: "在「入门」或「深化」记下几次调音后，这里会帮你认出最常冒头的苛责老套路。",
    };
  }
  const counts: Record<string, number> = {};
  const samples: Record<string, string> = {};
  let volSum = 0;
  let lowVolumeCount = 0;

  for (const item of list) {
    const v = Math.max(0, Math.min(10, Math.round(Number(item.volume ?? 4) || 0)));
    volSum += v;
    if (v <= 3) lowVolumeCount += 1;
    const text = `${item.quote || ""} ${item.note || ""}`;
    let matchedAny = false;
    for (const rule of CRITIC_THEME_RULES) {
      if (rule.re.test(text)) {
        matchedAny = true;
        counts[rule.key] = (counts[rule.key] || 0) + 1;
        if (!samples[rule.key] && item.quote) samples[rule.key] = String(item.quote).trim();
      }
    }
    if (!matchedAny) {
      counts.other = (counts.other || 0) + 1;
      if (!samples.other && item.quote) samples.other = String(item.quote).trim();
    }
  }

  const labelMap: Record<string, string> = { other: "日常紧绷提醒" };
  for (const r of CRITIC_THEME_RULES) labelMap[r.key] = r.label;
  const themes = Object.keys(counts)
    .map((key) => ({
      key,
      label: labelMap[key] || "日常紧绷提醒",
      count: counts[key],
      sampleQuote: samples[key] || "",
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  const avgVolume = Number((volSum / list.length).toFixed(1));
  const topTheme = themes[0];
  const insightText = topTheme
    ? `最近 ${list.length} 次调音里，平均把声音拧到了 ${avgVolume} / 10；最常反复播报的主题是「${topTheme.label}」（出现 ${topTheme.count} 次），下次一听见开头就能提前认出它。`
    : `最近共记录 ${list.length} 次调音，平均降噪至 ${avgVolume} / 10。`;

  return {
    totalCount: list.length,
    avgVolume,
    lowVolumeCount,
    themes,
    insightText,
  };
}

/* ==================== 工坊 3：微瑕小实验 深化与沉淀 ==================== */

export const EXPERIMENT_EXPECTANCY_PRINCIPLE =
  "试完如果还带 2 到 3 分紧张也算成功，重点是亲眼核对真实后果，而不是追求全程毫无波澜。";

export interface ExperimentLadderItem {
  id: string;
  label: string;
  worry: string;
  defaultSeverity: number;
  defaultDistress: number;
}

export type ExperimentLadderBand = "mild" | "moderate";

const EXPERIMENT_LADDER_DATA: Record<
  ExperimentLadderBand,
  {
    band: ExperimentLadderBand;
    label: string;
    rangeLabel: string;
    byStage: Record<ChildStageId, readonly ExperimentLadderItem[]>;
  }
> = {
  mild: {
    band: "mild",
    label: "轻度 2 到 3 分",
    rangeLabel: "不安感 2–3 分",
    byStage: {
      all: [
        {
          id: "lad_m_all_1",
          label: "给朋友发消息只核对一遍就发出，不反复重读",
          worry: "漏了一个标点或错字，对方觉得我粗心。",
          defaultSeverity: 3,
          defaultDistress: 3,
        },
        {
          id: "lad_m_all_2",
          label: "客厅沙发靠垫今晚随手放好，不逐个摆齐",
          worry: "看着不整齐，心里发毛像事情没做完。",
          defaultSeverity: 2,
          defaultDistress: 3,
        },
        {
          id: "lad_m_all_3",
          label: "晚饭照常营养搭配，只省去精致摆盘",
          worry: "家人会觉得今天凑合、不够用心。",
          defaultSeverity: 3,
          defaultDistress: 2,
        },
      ],
      preschool: [
        {
          id: "lad_m_pre_1",
          label: "玩具收进大筐即可，今晚不按颜色大小分类",
          worry: "不分类归位，孩子以后会养成邋遢习惯。",
          defaultSeverity: 3,
          defaultDistress: 3,
        },
        {
          id: "lad_m_pre_2",
          label: "亲子涂鸦画出边框时，不擦掉重画",
          worry: "画得不整齐，这次陪伴就没做好。",
          defaultSeverity: 2,
          defaultDistress: 2,
        },
      ],
      primary: [
        {
          id: "lad_m_pri_1",
          label: "日常练习本容许两处不够工整的字，不擦掉重写",
          worry: "老师看到字不够漂亮，觉得家长没盯紧。",
          defaultSeverity: 3,
          defaultDistress: 3,
        },
        {
          id: "lad_m_pri_2",
          label: "随手记的晚间清单有涂改，不重新誊写",
          worry: "清单乱糟糟，像把生活也弄乱了。",
          defaultSeverity: 2,
          defaultDistress: 2,
        },
      ],
      teen: [
        {
          id: "lad_m_teen_1",
          label: "给孩子发一句日常关心，不反复润色措辞",
          worry: "话不够巧妙，孩子会不回或者冷场。",
          defaultSeverity: 3,
          defaultDistress: 3,
        },
        {
          id: "lad_m_teen_2",
          label: "孩子书桌上的摆件按他喜欢的方式放，不替他对齐",
          worry: "桌面乱会影响他专注和状态。",
          defaultSeverity: 3,
          defaultDistress: 3,
        },
      ],
    },
  },
  moderate: {
    band: "moderate",
    label: "中度 4 到 6 分",
    rangeLabel: "不安感 4–6 分",
    byStage: {
      all: [
        {
          id: "lad_d_all_1",
          label: "家长群非紧急接龙晚回半小时，回复时不反复道歉",
          worry: "回晚了显得不上心，老师和其他家长会多想。",
          defaultSeverity: 5,
          defaultDistress: 5,
        },
        {
          id: "lad_d_all_2",
          label: "晚饭少做一个菜，给自己省下二十分钟喘息",
          worry: "家人觉得我懈怠了，没把大家照顾周全。",
          defaultSeverity: 4,
          defaultDistress: 5,
        },
        {
          id: "lad_d_all_3",
          label: "把一项日常带娃琐事交给伴侣或家人，按对方节奏做完",
          worry: "对方做得没我细致，中途会出岔子要返工。",
          defaultSeverity: 6,
          defaultDistress: 6,
        },
      ],
      preschool: [
        {
          id: "lad_d_pre_1",
          label: "出门让孩子穿自己选的混搭衣服，不反复劝换",
          worry: "路上遇到熟人，别人觉得我没把孩子打理好。",
          defaultSeverity: 5,
          defaultDistress: 5,
        },
        {
          id: "lad_d_pre_2",
          label: "今晚绘本顺着孩子翻的两页聊完就收尾，不硬读整本",
          worry: "没按表读完，耽误了亲子阅读节奏。",
          defaultSeverity: 4,
          defaultDistress: 5,
        },
      ],
      primary: [
        {
          id: "lad_d_pri_1",
          label: "错题留一两道明早再改，今晚准点合上本子睡觉",
          worry: "今晚没全部清零，明天上课会跟不上。",
          defaultSeverity: 6,
          defaultDistress: 6,
        },
        {
          id: "lad_d_pri_2",
          label: "只提醒一次整理书包，不二次开包逐件复查非必需文具",
          worry: "明天漏带普通文具，老师会怪家长不负责。",
          defaultSeverity: 5,
          defaultDistress: 5,
        },
      ],
      teen: [
        {
          id: "lad_d_teen_1",
          label: "留出一顿完全不谈成绩和排名的晚饭，只聊日常",
          worry: "不趁吃饭敲警钟，孩子会彻底松懈。",
          defaultSeverity: 5,
          defaultDistress: 6,
        },
        {
          id: "lad_d_teen_2",
          label: "周末留出一小时彻底空白，不安排任何加练或复盘",
          worry: "少抓这一小时，升学进度会被拉开差距。",
          defaultSeverity: 6,
          defaultDistress: 5,
        },
      ],
    },
  },
};

export function getExperimentLadderByStage(
  stageId: ChildStageId,
  band: ExperimentLadderBand = "mild",
) {
  const safeBand: ExperimentLadderBand = band === "moderate" ? "moderate" : "mild";
  const cfg = EXPERIMENT_LADDER_DATA[safeBand];
  const st: ChildStageId = cfg.byStage[stageId] ? stageId : "all";
  return {
    band: cfg.band,
    label: cfg.label,
    rangeLabel: cfg.rangeLabel,
    principle: EXPERIMENT_EXPECTANCY_PRINCIPLE,
    items: cfg.byStage[st].map((item) => ({ ...item })),
  };
}

export interface ExperimentExpectancySummary {
  totalCount: number;
  completedCount: number;
  pendingCount: number;
  avgExpected: number | null;
  avgActual: number | null;
  avgDrop: number | null;
  summaryText: string;
  pendingItems: ExperimentRecord[];
  completedItems: Array<ExperimentRecord & { gap: number }>;
}

export function summarizeExperimentExpectancyGap(
  records: ExperimentRecord[],
): ExperimentExpectancySummary {
  const valid = (Array.isArray(records) ? records : []).filter(
    (item) => item && item.id !== "web-draft" && item.source !== "web_draft",
  );
  const completed = valid.filter((item) => item.actual_scale !== null && item.actual_scale !== undefined);
  const pending = valid.filter((item) => item.actual_scale === null || item.actual_scale === undefined);
  const round1 = (sum: number, cnt: number) => (cnt > 0 ? Number((sum / cnt).toFixed(1)) : null);

  const avgExpected = round1(
    completed.reduce((acc, i) => acc + i.worry_scale, 0),
    completed.length,
  );
  const avgActual = round1(
    completed.reduce((acc, i) => acc + (i.actual_scale ?? 0), 0),
    completed.length,
  );
  const avgDrop = round1(
    completed.reduce((acc, i) => acc + (i.worry_scale - (i.actual_scale ?? 0)), 0),
    completed.length,
  );

  let summaryText =
    "先立下并补记 1 次低后果微瑕小实验，这里会自动替你汇总「预计 vs 实际」的真实落差。";
  if (completed.length > 0 && avgActual !== null && avgDrop !== null) {
    summaryText =
      avgDrop >= 0
        ? `已完成 ${completed.length} 次现实核对：平均预计担心 ${avgExpected} / 10，实际后果平均 ${avgActual} / 10（比预计轻了 ${avgDrop} 分）。`
        : `已完成 ${completed.length} 次现实核对：平均预计担心 ${avgExpected} / 10，实际感受平均 ${avgActual} / 10。`;
  } else if (pending.length > 0) {
    summaryText = `你有 ${pending.length} 条实验等待补记事后结果；点下方条目即可一键切回补填真实发生的情况。`;
  }

  return {
    totalCount: valid.length,
    completedCount: completed.length,
    pendingCount: pending.length,
    avgExpected,
    avgActual,
    avgDrop,
    summaryText,
    pendingItems: pending.slice(0, 8),
    completedItems: completed.slice(0, 8).map((item) => ({
      ...item,
      gap: item.worry_scale - (item.actual_scale ?? 0),
    })),
  };
}

/* ==================== 工坊 4：先降温再对自己说 深化与沉淀 ==================== */

export const BRAKE_SIGNAL_OPTIONS: readonly string[] = [
  "喉咙发紧、说话语速突然加快",
  "胸口发闷、忍不住想拔高嗓门",
  "肩颈端起僵硬、眉头锁紧",
  "手忍不住伸过去替孩子擦掉重写",
  "太阳穴发胀、心里冒出“怎么又这样”",
  "胃部发沉、觉得今晚全要失控",
];

export const BRAKE_ACTION_OPTIONS: readonly string[] = [
  "先退后半步喝一口温水，默数三秒再开口",
  "把手从作业本拿开，垂下肩膀拉长呼气 6 秒",
  "轻声说“我先去阳台透两分钟气”，暂时离开书桌",
  "双脚踩实地面十秒，把注意力放回脚底支撑感",
];

export const BRAKE_PLAN_B_OPTIONS: readonly string[] = [
  "如果已经冲口说出重话，立刻停住并说“我太急了，先歇三分钟”",
  "请身边家人临时接手十分钟，先照顾好自己的呼吸",
];

export function buildBodyBrakeAnchor(input: {
  signal: string;
  action: string;
  planB?: string;
}): (Partial<IfThenAnchorRecord> & { trigger: string; action: string }) | null {
  const s = String(input.signal || "").trim();
  const a = String(input.action || "").trim();
  const p = String(input.planB || "").trim();
  if (!s || !a) return null;
  return {
    trigger: s,
    action: a,
    plan_b: p || BRAKE_PLAN_B_OPTIONS[0],
    cadence: "随时触发",
    review_status: "",
    source: "up_l2_brake",
  };
}

export interface PersonalSoothingItem {
  id: string;
  text: string;
  savedAt: string;
  temp: number;
  isPinned: boolean;
}

export function buildPersonalSoothingLibrary(
  coolDownNotes: CoolDownNoteRecord[],
  pinnedId = "",
): PersonalSoothingItem[] {
  const seen = new Set<string>();
  const items: PersonalSoothingItem[] = [];
  (Array.isArray(coolDownNotes) ? coolDownNotes : []).forEach((note, idx) => {
    if (!note) return;
    const text = String(note.self_kind || "").trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    const id = String(note.id || `soothe-${idx}`);
    items.push({
      id,
      text,
      savedAt: formatDisplayTimestamp(note.savedAt),
      temp: Number.isFinite(Number(note.temp)) ? Math.round(Number(note.temp)) : 6,
      isPinned: Boolean(pinnedId && pinnedId === id),
    });
  });
  items.sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  return items;
}

/* ==================== 工坊 5：气话换法翻卡 深化与沉淀 ==================== */

export const FALLBACK_PHRASE_SCENES: readonly PhraseSceneMeta[] = [
  {
    scene: "作业拖延",
    heading: "作业场景",
    action_tip: "站离书桌一步远，手别按在练习册上，音量压到平时说话的七成。",
    reply_guides: [
      {
        trigger: "若孩子翻白眼说“你别管我”",
        reply: "稳住 3 秒接：“行，这二十分钟我不进来打扰，需要查题或喝水叫我。”转身带门。",
      },
      {
        trigger: "若孩子闷头一声不吭",
        reply: "稳住 3 秒接：“看着是真卡住了，先喝两口温水歇五分钟，咱们回来只看最简单那一问。”",
      },
    ],
  },
  {
    scene: "睡前冲突",
    heading: "睡前场景",
    action_tip: "提前 15 分钟把客厅大灯换成暖黄小灯，大人先把自己的手机插上客厅充电线。",
    reply_guides: [
      {
        trigger: "若孩子喊“我根本不困睡不着”",
        reply: "接：“青春期确实容易晚点才有困意，不用硬逼自己秒睡，关了大灯闭眼歇着就行。”",
      },
    ],
  },
  {
    scene: "手机使用",
    heading: "手机使用",
    action_tip: "收手机前先站到旁边看十秒他在玩什么，再温和报时。",
    reply_guides: [
      {
        trigger: "若孩子呛“你自己天天也刷手机”",
        reply: "接：“你说得对，我有时也刷得停不下来；今晚九点半我的手机也搁茶几充电，你监督我。”",
      },
    ],
  },
  {
    scene: "亲子沟通",
    heading: "亲子沟通",
    action_tip: "先听完不急着给方案，留住愿意接着聊的门缝。",
    reply_guides: [
      {
        trigger: "若孩子呛“说了你也不懂”",
        reply: "接：“确实，你们班里好多事我以前没经历过；我今天不乱出主意，就当个听众行不？”",
      },
    ],
  },
  {
    scene: "出门准备",
    heading: "出门准备",
    action_tip: "用具体倒计时和二选一替代连声催促。",
    reply_guides: [
      {
        trigger: "若孩子起床气甩脸不吭声",
        reply: "接：“早起还没清醒太正常了，温水放桌上了，咱们安静吃早饭不唠叨。”",
      },
    ],
  },
  {
    scene: "养育耗竭",
    heading: "养育耗竭",
    action_tip: "电量见底时如实说出自己的累，把疲惫和孩子分开。",
    reply_guides: [
      {
        trigger: "若深夜自责反刍停不下来",
        reply: "手贴胸口默念：“今天太累了才没稳住，这不是坏家长，明早说句软话就行。”",
      },
    ],
  },
];

export interface ReplyGuideEntry {
  id: string;
  scene: string;
  trigger: string;
  reply: string;
}

export function collectSceneReplyGuides(
  scenesList: readonly PhraseSceneMeta[] = [],
  activeScene = "全部",
): ReplyGuideEntry[] {
  const source = scenesList.length > 0 ? scenesList : FALLBACK_PHRASE_SCENES;
  const all: ReplyGuideEntry[] = [];
  for (const meta of source) {
    if (!meta) continue;
    const rawScene = String(meta.scene || "").trim();
    const sceneName = rawScene === "妈妈耗竭" ? "养育耗竭" : rawScene;
    const guides = Array.isArray(meta.reply_guides) ? meta.reply_guides : [];
    guides.forEach((g, idx) => {
      if (!g || !g.trigger || !g.reply) return;
      all.push({
        id: `${sceneName}-${idx}`,
        scene: sceneName,
        trigger: String(g.trigger).trim(),
        reply: String(g.reply).trim(),
      });
    });
  }
  if (!activeScene || activeScene === "全部") return all;
  return all.filter((item) => item.scene === activeScene);
}

export interface DiaryPhraseSnippet {
  id: string;
  scene: string;
  shortLabel: string;
  fullText: string;
}

export function extractDiarySnippetsForPhrases(
  diaries: readonly DiaryRecord[] | null | undefined,
  limit = 5,
): DiaryPhraseSnippet[] {
  const list = Array.isArray(diaries) ? diaries : [];
  const seen = new Set<string>();
  const out: DiaryPhraseSnippet[] = [];
  for (let idx = 0; idx < list.length && out.length < limit; idx += 1) {
    const item = list[idx];
    if (!item) continue;
    const raw = String(
      item.automatic_thought || item.event_description || item.raw_text || item.behavior || "",
    )
      .replace(/\s+/g, " ")
      .trim();
    if (!raw || raw.length < 4) continue;
    const fullText = raw.slice(0, 80);
    if (seen.has(fullText)) continue;
    seen.add(fullText);
    const scene = String(item.scene || "亲子沟通").trim() || "亲子沟通";
    const shortLabel = fullText.length > 16 ? `${fullText.slice(0, 16)}…` : fullText;
    out.push({
      id: String(item.id || `diary-snip-${idx}`),
      scene,
      shortLabel,
      fullText,
    });
  }
  return out;
}

export interface PhraseFollowupItem {
  id: string;
  scene: string;
  rawPhrase: string;
  betterPhrase: string;
  sourceLabel: string;
  isEffective: boolean;
}

export function buildPhraseFollowupItems(
  tonightPhrases: readonly string[],
  customSwaps: readonly PhraseSwapItem[],
  effectivePhrases: readonly EffectivePhraseRecord[],
): PhraseFollowupItem[] {
  const effSet = new Set(
    (Array.isArray(effectivePhrases) ? effectivePhrases : [])
      .map((item) => normalizePhraseText(item.text))
      .filter(Boolean),
  );
  const seen = new Set<string>();
  const items: PhraseFollowupItem[] = [];

  (Array.isArray(customSwaps) ? customSwaps : []).forEach((swap, idx) => {
    if (!swap) return;
    const better = normalizePhraseText(swap.better_phrase);
    if (!better || seen.has(better)) return;
    seen.add(better);
    items.push({
      id: String(swap.id || `fu-custom-${idx}`),
      scene: String(swap.scene || "亲子沟通"),
      rawPhrase: normalizePhraseText(swap.raw_phrase),
      betterPhrase: better,
      sourceLabel: "自建翻卡",
      isEffective: effSet.has(better),
    });
  });

  (Array.isArray(tonightPhrases) ? tonightPhrases : []).forEach((phrase, idx) => {
    const clean = normalizePhraseText(phrase);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    items.push({
      id: `fu-tonight-${idx}`,
      scene: "今晚试一句",
      rawPhrase: "",
      betterPhrase: clean,
      sourceLabel: "今晚收藏",
      isEffective: effSet.has(clean),
    });
  });

  return items;
}

/* ==================== 工坊 6：规则松动与失误三层拆解 ==================== */

export const RIGID_WORD_PATTERNS: readonly string[] = [
  "必须",
  "应该",
  "绝不能",
  "绝对不能",
  "每天都要",
  "每次都",
  "满分",
  "否则就",
  "一点错都不能",
  "不能发火",
];

const RULE_WORKSHOP_PRESETS: Record<
  ChildStageId,
  { rigidRules: readonly string[]; exceptionClauses: readonly string[] }
> = {
  all: {
    rigidRules: [
      "我每天都要情绪稳定，绝对不能对孩子发火。",
      "每件事我都必须安排妥当，否则就不算好家长。",
      "陪孩子就应该全程耐心，一点错都不能出。",
    ],
    exceptionClauses: [
      "下班超 8 点或头疼时，允许只陪 10 分钟",
      "今晚电量见底，允许先稳住自己再简短收尾",
      "一时急了，允许先停三秒、事后再温和修复",
    ],
  },
  preschool: {
    rigidRules: [
      "我每天都要按表读绘本，绝不能打乱作息。",
      "娃在外哭闹必须立刻安抚好，否则就是没带好。",
      "陪玩时应该全程温柔，不能发火。",
    ],
    exceptionClauses: [
      "下班超 8 点或头疼时，允许只读孩子翻到的两页",
      "今晚电量见底，晚睡二十分钟也来得及",
      "太累时玩具先收进大筐，改天再分类",
    ],
  },
  primary: {
    rigidRules: [
      "每天作业必须盯到全对工整，一点错都不能留。",
      "陪写作业绝对不能发火，每次都要心平气和。",
      "九点前必须全收尾，否则就说明习惯全垮了。",
    ],
    exceptionClauses: [
      "今晚电量见底，留一两道明早再看",
      "下班超 8 点或头疼时，允许先只盯最关键一科",
      "卡壳超十分钟时，允许双方先歇五分钟",
    ],
  },
  teen: {
    rigidRules: [
      "每次沟通都应该说到点上，绝对不能僵住。",
      "成绩作息必须盯到满分，否则就来不及了。",
      "孩子顶嘴时绝不能发火，必须当场沟通顺畅。",
    ],
    exceptionClauses: [
      "今晚电量见底，留一句温和门缝明天再聊",
      "下班超 8 点或头疼时，允许晚饭先不谈成绩",
      "语气冲时先退一步，晚点再补一句关心",
    ],
  },
};

const RULE_SOFTEN_PAIRS: readonly [RegExp, string][] = [
  [/[，,；;]?\s*否则就[^。！？!?.]*/g, ""],
  [/一点错都不能[留出犯有]?/g, "允许偶有小疏漏"],
  [/绝对不能|绝不能/g, "尽量避免"],
  [/不能发火/g, "尽量少动气"],
  [/每天都要/g, "平时精力够时尽量"],
  [/每次都要?/g, "平时尽量"],
  [/拿到满分状态|做到满分/g, "稳步推进"],
  [/满分/g, "稳妥用心"],
  [/一定要|必须/g, "尽量"],
  [/应该/g, "希望尽量"],
  [/尽量尽量/g, "尽量"],
];

export const ERROR_LOAD_OPTIONS: readonly string[] = [
  "连轴加班",
  "昨晚缺觉",
  "同时顾多件事",
  "临时突发状况",
  "身体不舒服",
];

export const ERROR_CHILD_ACCEPTED_PRESETS: readonly string[] = [
  "这一次小疏漏不改变孩子依然被认真爱着，我也依然在用心陪伴",
  "事情出了小岔子可以慢慢补，我和孩子之间的安稳连接没有坏掉",
  "今天没按满分走完，但孩子依然是被接纳的，我也不用拿一件事否定自己",
];

export const RULE_EXCEPTION_SCENES: readonly string[] = ["作业", "睡前", "吃饭", "周末"];

export const RULE_EXCEPTION_PRESETS_BY_SCENE: Record<string, readonly string[]> = {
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
    "身体疲惫的周末允许取消一项外出安排，在家轻松待半天",
    "客厅留一点日常凌乱，周末晚上只收走影响走动的物品",
  ],
};

export const RULE_SAFETY_RED_LINE =
  "安全与基本照护红线：儿童人身安全、按时接送、医疗与基本营养照护不适用弹性例外。";

export function detectRigidWords(text: string): string[] {
  const s = String(text || "");
  return s ? RIGID_WORD_PATTERNS.filter((w) => s.includes(w)) : [];
}

export function getRuleWorkshopPresets(stageId: ChildStageId) {
  const id = RULE_WORKSHOP_PRESETS[stageId] ? stageId : "all";
  return {
    stageId: id,
    rigidRules: [...RULE_WORKSHOP_PRESETS[id].rigidRules],
    exceptionClauses: [...RULE_WORKSHOP_PRESETS[id].exceptionClauses],
  };
}

export function buildFlexibleGuidePreview(input: {
  rigidRule?: string;
  exceptionClause?: string;
}): string {
  const r = String(input.rigidRule || "").trim();
  const e = String(input.exceptionClause || "").trim().replace(/[。！？!?]+$/, "");
  if (!r) return e ? `平时精力够时尽量照顾好这份用心；${e}。` : "";
  const core =
    RULE_SOFTEN_PAIRS.reduce((acc, [re, rep]) => acc.replace(re, rep), r)
      .replace(/[，,；;。！？!?]+$/g, "")
      .trim() || r.replace(/[。！？!?]+$/, "");
  return `${core}；${e || "精力见底或突发忙乱时，允许先照顾好自己再留余地"}。`;
}

export function buildErrorThreeLayersSummary(input: {
  fact?: string;
  loads?: string[];
  selfConviction?: string;
  stripped?: boolean;
  nextStep?: string;
}) {
  const f = String(input.fact || "").trim();
  const ls = Array.isArray(input.loads) ? input.loads.map((v) => v.trim()).filter(Boolean) : [];
  const sc = String(input.selfConviction || "").trim();
  const st = Boolean(input.stripped);
  const ns = String(input.nextStep || "").trim();
  const parts = [
    f && `客观小事：${f}`,
    ls.length > 0 && `当时负荷：${ls.join("、")}`,
    sc && (st ? `已划掉多余定罪（原念头：${sc}）` : `附加定罪：${sc}`),
    ns && `轻补救一步：${ns}`,
  ].filter(Boolean);
  return {
    fact: f,
    loads: ls,
    selfConviction: sc,
    stripped: st,
    nextStep: ns,
    plainSummary: parts.length ? `${parts.join("；")}。` : "",
    reframedSentence: f
      ? `这件事只是「${f}」${ls.length ? `，当时正顶着${ls.join("、")}` : ""}；只说明此刻忙乱，不代表我没用心${ns ? `，下一步先${ns}` : ""}。`
      : "",
  };
}

export function buildFatigueExceptionLibrary(
  ruleRewrites: readonly RuleRewriteRecord[],
  activeScene = "作业",
) {
  const scene = RULE_EXCEPTION_SCENES.includes(activeScene) ? activeScene : RULE_EXCEPTION_SCENES[0];
  const saved = (Array.isArray(ruleRewrites) ? ruleRewrites : [])
    .filter((item) => item && item.kind === "exception" && String(item.exception_clause || "").trim())
    .map((item, idx) => ({
      id: String(item.id || `exc-custom-${idx}`),
      scene: RULE_EXCEPTION_SCENES.includes(String(item.scene || "")) ? String(item.scene) : "作业",
      text: String(item.exception_clause || "").trim(),
      savedAt: formatDisplayTimestamp(item.savedAt),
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

export function buildFlexibleFamilyGuideBook(ruleRewrites: readonly RuleRewriteRecord[]) {
  const list = Array.isArray(ruleRewrites) ? ruleRewrites : [];
  const guides: Array<{
    id: string;
    rigidRule: string;
    flexibleGuide: string;
    exceptionClause: string;
    savedAt: string;
  }> = [];
  const exceptions: Array<{ id: string; scene: string; text: string; savedAt: string }> = [];
  const seenGuides = new Set<string>();

  list.forEach((item, idx) => {
    if (!item) return;
    if (item.kind === "exception") {
      const clause = String(item.exception_clause || "").trim();
      if (clause) {
        exceptions.push({
          id: String(item.id || `fb-exc-${idx}`),
          scene: String(item.scene || "日常"),
          text: clause,
          savedAt: formatDisplayTimestamp(item.savedAt),
        });
      }
      return;
    }
    if (item.kind !== "error") {
      const flex = String(item.flexible_guide || "").trim();
      if (flex && !seenGuides.has(flex)) {
        seenGuides.add(flex);
        guides.push({
          id: String(item.id || `fb-guide-${idx}`),
          rigidRule: String(item.rigid_rule || "").trim(),
          flexibleGuide: flex,
          exceptionClause: String(item.exception_clause || "").trim(),
          savedAt: formatDisplayTimestamp(item.savedAt),
        });
      }
    }
  });

  const lines = ["【我的弹性家规】"];
  guides.forEach((g, i) => lines.push(`${i + 1}. ${g.flexibleGuide}`));
  if (exceptions.length) {
    lines.push("【疲惫例外条款】");
    exceptions.forEach((e) => lines.push(`- ${e.scene}：${e.text}`));
  }
  lines.push(RULE_SAFETY_RED_LINE);

  return {
    guideCount: guides.length,
    exceptionCount: exceptions.length,
    guides,
    exceptions,
    copyText: guides.length || exceptions.length ? lines.join("\n") : "",
  };
}

/* ==================== 工坊 7：睡前 90 秒合上今天 ==================== */

export const BEDTIME_WORRY_PRESETS: readonly string[] = [
  "晚上催作业拔高了声音",
  "没按计划陪读完",
  "陪娃时分心看手机",
  "对家人语气有点冲",
  "明天的安排还没理完",
];

export const BEDTIME_STEADY_PRESETS: readonly string[] = [
  "按时把晚饭端上桌",
  "发火前忍住停了三秒",
  "很累还是陪他洗漱完",
  "今天准时接送和沟通完",
  "睡前把明天物品放好了",
];

export const BEDTIME_DRAWER_TIMES: readonly string[] = [
  "明早 8:00",
  "明早送完娃后",
  "明天午休 12:30",
  "明天晚饭前",
];

export type MorningReviewStatusKey = "handled" | "not_serious" | "deferred";

export const MORNING_REVIEW_STATUSES: readonly { key: MorningReviewStatusKey; label: string }[] = [
  { key: "handled", label: "已顺手处理" },
  { key: "not_serious", label: "白天发现没那么严重" },
  { key: "deferred", label: "再往后放一步" },
];

const MORNING_STATUS_LABEL_MAP: Record<string, string> = {
  handled: "已顺手处理",
  not_serious: "白天发现没那么严重",
  deferred: "再往后放一步",
};

export function buildBedtimeClosureSlip(input: {
  worryText?: string;
  steadyThing?: string;
  drawerPut?: boolean;
}) {
  const worry = String(input.worryText || "").trim();
  const steady = String(input.steadyThing || "").trim();
  const put = Boolean(input.drawerPut);
  const closingLine = put
    ? "今晚不审案，这件事先放进明早抽屉。今天做到这里就够了，不完美的一天也可以安心睡。"
    : "今天不必拿一次小插曲一票否决整天，做到这里就够了，不完美的一天也可以安心睡。";
  const parts = [
    worry && `${put ? "已放进明早抽屉" : "今晚打转的小事"}：${worry}`,
    steady && `今天做稳的小事：${steady}`,
  ].filter(Boolean);
  return {
    worryText: worry,
    steadyThing: steady,
    drawerPut: put,
    drawerStatus: put ? "已暂存明早抽屉，今晚不审案" : "点一下放进明早抽屉，今晚不审案",
    closingLine,
    plainSummary: parts.length ? `${parts.join("；")}。` : closingLine,
  };
}

export function buildMorningDrawerReviewList(bedtimeClosures: readonly BedtimeClosureRecord[]) {
  const items = (Array.isArray(bedtimeClosures) ? bedtimeClosures : [])
    .filter((item) => item && String(item.worry_text || "").trim())
    .map((item, idx) => {
      const status = String(item.morning_status || "").trim();
      const safeStatus = MORNING_STATUS_LABEL_MAP[status] ? (status as MorningReviewStatusKey) : "";
      return {
        id: String(item.id || `bed-rev-${idx}`),
        savedAt: formatDisplayTimestamp(item.savedAt),
        worryText: String(item.worry_text || "").trim(),
        steadyThing: String(item.steady_thing || "").trim(),
        drawerPut: Boolean(item.drawer_put),
        drawerTime: String(item.drawer_time || "明早 8:00").trim() || "明早 8:00",
        morningStatus: safeStatus,
        morningStatusLabel: safeStatus ? MORNING_STATUS_LABEL_MAP[safeStatus] : "待次日轻回看",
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

export function buildSteadyThingsWall(bedtimeClosures: readonly BedtimeClosureRecord[]) {
  const seen = new Set<string>();
  const items: Array<{ id: string; savedAt: string; text: string; closingLine: string }> = [];
  (Array.isArray(bedtimeClosures) ? bedtimeClosures : []).forEach((item, idx) => {
    if (!item) return;
    const text = String(item.steady_thing || "").trim();
    if (!text) return;
    const key = `${item.id || idx}:${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({
      id: String(item.id || `steady-${idx}`),
      savedAt: formatDisplayTimestamp(item.savedAt),
      text,
      closingLine: String(item.closing_line || "").trim(),
    });
  });
  return items;
}

/* ==================== 工坊 8：刷群 60 秒降温断比较 ==================== */

export const COMPARE_TRIGGER_SOURCES: readonly string[] = [
  "班级群晒成绩",
  "家长群比进度",
  "育儿帖焦虑",
  "亲友对比",
];

export const COMPARE_REALITY_CHECK_PRESETS: readonly string[] = [
  "群里和帖子里展示的是剪裁过的高光瞬间，不是别人家的完整日常",
  "每个孩子的节奏和底座不同，一页聊天记录定不了我家孩子的未来",
  "我刷完心里发慌，是因为我很在意孩子，但这会儿继续刷只会更耗电",
];

export const COMPARE_NOISE_LAYERS: readonly {
  tone: "celadon" | "warm";
  tag: string;
  title: string;
  detail: string;
}[] = [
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

export const COMPARE_NEXT_STEP_PRESETS: readonly string[] = [
  "把手机反扣到客厅桌角，去喝半杯温水，只看自家今晚这一件小事",
  "确认完老师硬通知就退出聊天窗口，陪孩子安静读十分钟或早点洗漱",
  "今晚先不加任何额外练习，按原本的七分节奏平稳收尾",
];

export const COMPARE_BOUNDARY_PRESETS: readonly string[] = [
  "班群只保留老师正式通知提醒，家长闲聊时段设为免打扰",
  "每天只在午休和晚饭后各看一次家长群，其余时间把群聊折叠",
  "睡前一小时不刷育儿对比帖和升学焦虑视频",
  "把学校硬通知单独记到备忘，不反复上下翻聊天记录看别人进度",
];

export function buildCompareBoundaryAnchor(input: {
  selectedRules?: string[];
  customRule?: string;
}): (Partial<IfThenAnchorRecord> & { trigger: string; action: string }) | null {
  const list = [
    ...(Array.isArray(input.selectedRules) ? input.selectedRules : []),
    String(input.customRule || "").trim(),
  ]
    .map((s) => s.trim())
    .filter(Boolean);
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

export interface NormalizedComparisonNote {
  id: string;
  savedAt: string;
  triggerSource: string;
  beforeTemp: number;
  afterTemp: number | null;
  hasAfterTemp: boolean;
  drop: number | null;
  dropLabel: string;
  realityNote: string;
  nextStep: string;
  noiseRules: string[];
}

export function normalizeComparisonNote(
  raw: PreventionNoteRecord,
  idx = 0,
): NormalizedComparisonNote {
  const beforeTemp = parseOptionalTemp(raw.before_temp);
  const afterTemp = parseOptionalTemp(raw.after_temp);
  const safeBefore = beforeTemp === null ? 6 : beforeTemp;
  const drop = afterTemp !== null ? safeBefore - afterTemp : null;
  return {
    id: String(raw.id || `cmp-${idx}`),
    savedAt: formatDisplayTimestamp(raw.savedAt),
    triggerSource: String(raw.trigger_source || "消息比较心慌").trim(),
    beforeTemp: safeBefore,
    afterTemp,
    hasAfterTemp: afterTemp !== null,
    drop,
    dropLabel:
      afterTemp === null
        ? `降温前 ${safeBefore} 分 / 待补记降温后`
        : drop !== null && drop > 0
          ? `${safeBefore} 分 → ${afterTemp} 分（降了 ${drop} 分）`
          : drop === 0
            ? `${safeBefore} 分 → ${afterTemp} 分（持平）`
            : `${safeBefore} 分 → ${afterTemp} 分（先歇一会）`,
    realityNote: String(raw.reality_note || "").trim(),
    nextStep: String(raw.next_step || raw.note || "").trim(),
    noiseRules: Array.isArray(raw.noise_rules) ? raw.noise_rules : [],
  };
}

export function summarizeComparisonDrop(preventionNotes: readonly PreventionNoteRecord[]) {
  const items = (Array.isArray(preventionNotes) ? preventionNotes : [])
    .filter((item) => item && item.kind === "comparison")
    .map((item, idx) => normalizeComparisonNote(item, idx));

  const completed = items.filter((item) => item.hasAfterTemp);
  const pending = items.filter((item) => !item.hasAfterTemp);
  const round1 = (sum: number, cnt: number) => (cnt > 0 ? Number((sum / cnt).toFixed(1)) : null);

  const avgBefore = round1(
    completed.reduce((acc, i) => acc + i.beforeTemp, 0),
    completed.length,
  );
  const avgAfter = round1(
    completed.reduce((acc, i) => acc + (i.afterTemp ?? 0), 0),
    completed.length,
  );
  const avgDrop = round1(
    completed.reduce((acc, i) => acc + (i.beforeTemp - (i.afterTemp ?? 0)), 0),
    completed.length,
  );

  let summaryText =
    "先在「入门」记下一次 60 秒降温断比较，再在下方补记降温后心慌分值，这里会自动算出平均心慌落差。";
  if (completed.length > 0) {
    summaryText = `已记录 ${completed.length} 次降温前后对照：平均心慌从 ${avgBefore} 分回落到 ${avgAfter} 分（平均下降 ${avgDrop} 分）。`;
  } else if (pending.length > 0) {
    summaryText = `已有 ${pending.length} 条断比较记录等待补记降温后分值，轻点下方 0–10 分值按钮即可记录（含 0 分完全平复）。`;
  }

  return {
    totalCount: items.length,
    completedCount: completed.length,
    pendingCount: pending.length,
    avgBefore,
    avgAfter,
    avgDrop,
    summaryText,
    items,
  };
}

/* ==================== 工坊 9：低风险放手分工小约定 ==================== */

export const HANDOFF_EMERGENCY_URL = "/emergency?subtype=H3_child_harm_or_dv";
export const HANDOFF_SOLO_FALLBACK_LABEL = "暂无人可交接：今晚把非必需家务延到明天";

export const HANDOFF_CANDIDATES_BY_STAGE: Record<ChildStageId, readonly string[]> = {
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

export const HANDOFF_SOLO_DEFER_OPTIONS: readonly string[] = [
  "今晚客厅玩具和杂物只留出通道，归类整理安心延到明天",
  "非明早急穿的衣物今晚先不叠，明天有空再慢慢收",
  "今晚晚饭精简一个菜或选稳妥简餐，给自己省出二十分钟",
];

export const HANDOFF_BOTTOM_LINE_PRESETS: readonly string[] = [
  "九点半前洗漱完毕上床，其余顺序完全由对方决定",
  "把餐桌和台面擦净收稳即可，不用按我的摆放习惯来",
  "在安全范围内玩满二十分钟准时回家，过程我不中途过问",
];

export const HANDOFF_ALLOW_DIFF_PRESETS: readonly string[] = [
  "容许对方按自己的节奏和话术来做，我不站在旁边指点也不悄悄返工",
  "只要守住那一条底线，哪怕流程和我平时不一样也算顺利完成",
  "交出去后我就离开现场去另一间屋歇着，把控制权真正交给对方",
];

export const HANDOFF_REST_PRESETS: readonly string[] = [
  "关上门独处 20 分钟喝杯热茶，不看手机也不听门外动静",
  "戴上耳机听两首喜欢的歌或泡个脚歇满 15 分钟",
  "下楼慢走 20 分钟吹吹风，只照顾自己的呼吸和肩膀",
];

export type HandoffReviewStatusKey = "held_line" | "rested_ten_min" | "switched_solo";

export const HANDOFF_REVIEW_STATUSES: readonly { key: HandoffReviewStatusKey; label: string }[] = [
  { key: "held_line", label: "守住底线没返工" },
  { key: "rested_ten_min", label: "中途想接手但多歇了十分钟" },
  { key: "switched_solo", label: "暂不适合交接改做自我降级" },
];

const HANDOFF_REVIEW_LABEL_MAP: Record<string, string> = {
  held_line: "守住底线没返工",
  rested_ten_min: "中途想接手但多歇了十分钟",
  switched_solo: "暂不适合交接改做自我降级",
};

export function getHandoffCandidatesForStage(stageId: ChildStageId): string[] {
  return [...(HANDOFF_CANDIDATES_BY_STAGE[stageId] || HANDOFF_CANDIDATES_BY_STAGE.all)];
}

/** 安全守卫：必须在确认无暴力/胁迫与儿童安全风险后才放行放手分工表单。 */
export function canProceedHandoff(safetyConfirmed: boolean): boolean {
  return safetyConfirmed === true;
}

export function buildHandoffNonBlamePhrase(input: {
  taskTitle?: string;
  bottomLine?: string;
  allowDiff?: string;
  restPlan?: string;
  soloFallback?: boolean;
}): string {
  const task = String(input.taskTitle || "").trim();
  const line = String(input.bottomLine || "").trim().replace(/[。！？!?]+$/, "");
  const rest = String(input.restPlan || "").trim().replace(/[。！？!?]+$/, "");
  if (input.soloFallback) {
    return `今晚家里暂无人交接，我允许自己把「${task || "非必需家务"}」安心延到明天；先留出这段时间${rest || "歇二十分钟"}，照顾好自己的电量。`;
  }
  if (!task) return "";
  const parts = [`今晚「${task}」这一块拜托你全权负责`];
  if (line) parts.push(`只要守住「${line}」这条底线就行`);
  parts.push(input.allowDiff ? "具体顺序和做法我都听你的，不中途返工" : "按你顺手的方式来就好");
  if (rest) parts.push(`我先去${rest}，辛苦你啦`);
  return `${parts.join("，")}。`;
}

export function buildHandoffBookSummary(preventionNotes: readonly PreventionNoteRecord[]) {
  const items = (Array.isArray(preventionNotes) ? preventionNotes : [])
    .filter((item) => item && item.kind === "handoff")
    .map((item, idx) => {
      const status = String(item.review_status || "").trim();
      const safeStatus = HANDOFF_REVIEW_LABEL_MAP[status] ? (status as HandoffReviewStatusKey) : "";
      return {
        id: String(item.id || `ho-${idx}`),
        savedAt: formatDisplayTimestamp(item.savedAt),
        taskTitle: String(item.task_title || "低风险分工小约定").trim(),
        bottomLine: String(item.bottom_line || "").trim(),
        allowDiff: String(item.allow_diff || "").trim(),
        handoffPhrase: String(item.handoff_phrase || "").trim(),
        restPlan: String(item.rest_plan || "").trim(),
        soloFallback: Boolean(item.solo_fallback),
        reviewStatus: safeStatus,
        reviewLabel: safeStatus ? HANDOFF_REVIEW_LABEL_MAP[safeStatus] : "待事后轻复盘",
      };
    });

  const verifiedItems = items.filter(
    (item) =>
      item.reviewStatus === "held_line" ||
      item.reviewStatus === "rested_ten_min" ||
      item.soloFallback,
  );
  const restRecords = items.filter((item) => Boolean(item.restPlan));
  return {
    totalCount: items.length,
    verifiedCount: verifiedItems.length,
    restCount: restRecords.length,
    items,
    verifiedItems,
  };
}

/* ==================== 工坊 10：失控后 3 步去羞耻修复 ==================== */

export const REPAIR_BOUNDARY_REMINDERS: readonly string[] = [
  "不求孩子反过来安慰家长（不为自己的内疚向孩子索要安抚）",
  "不借道歉翻旧账（认下语气太冲后，不紧接着补一句“还不是因为你先磨蹭”）",
];

export const REPAIR_TEMP_PRESETS: readonly { label: string; value: number }[] = [
  { label: "3 分 平稳", value: 3 },
  { label: "5 分 有点紧", value: 5 },
  { label: "7 分 还能稳住", value: 7 },
  { label: "8 分 先降温", value: 8 },
];

export interface RepairStageTemplate {
  step1Ack: string;
  step2Separate: string;
  step3Next: string;
}

export const REPAIR_TEMPLATES_BY_STAGE: Record<ChildStageId, RepairStageTemplate> = {
  all: {
    step1Ack: "刚才我语气太冲、声音太大了，是我自己那会儿太急了。",
    step2Separate: "这不是你不好，你本身依然是被认真爱着的，只是刚才那件事卡住了。",
    step3Next: "下次我觉得自己要急起来时，先去喝口水停三分钟，平静下来我们再一起商量。",
  },
  preschool: {
    step1Ack: "刚才我声音太大把你吓到了，是我刚才太着急没稳住。",
    step2Separate: "不是你不乖，我一直都爱你，刚才只是我们俩都累了。",
    step3Next: "下次我觉得快发火时先抱抱自己吹三口气，咱们慢一点再来。",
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

export const REPAIR_WARMTH_TAGS: readonly string[] = [
  "气氛缓和了",
  "没继续反复自责",
  "孩子愿意继续说话了",
  "我自己肩颈松下来一点",
];

export function getRepairTemplateForStage(stageId: ChildStageId): RepairStageTemplate {
  return { ...(REPAIR_TEMPLATES_BY_STAGE[stageId] || REPAIR_TEMPLATES_BY_STAGE.all) };
}

export interface RepairCoolingGuardResult {
  blocked: boolean;
  reason: "unset" | "overheated" | "ready";
  canWrite: boolean;
  needsGrounding: boolean;
  temp: number | null;
  message: string;
}

/** 降温守卫：未选温度或 >=8 分时硬拦截修复书写，强制先完成 1 分钟着陆暂停。 */
export function evaluateRepairCoolingGuard(repairTemp: number | null | undefined): RepairCoolingGuardResult {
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

export function buildRepairThreeStepPhrase(input: {
  step1Ack?: string;
  step2Separate?: string;
  step3Next?: string;
}): string {
  return [input.step1Ack, input.step2Separate, input.step3Next]
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .join(" ");
}

export interface RepairHistoryViewItem {
  id: string;
  kind: string;
  savedAt: string;
  temp: number | null;
  tempLabel: string;
  step1Ack: string;
  step2Separate: string;
  step3Next: string;
  fullPhrase: string;
  warmthTags: string[];
  warmthNote: string;
}

export function buildRepairHistoryView(
  repairRecords: readonly RepairRecord[],
): RepairHistoryViewItem[] {
  return (Array.isArray(repairRecords) ? repairRecords : [])
    .filter(
      (item) =>
        item &&
        item.source !== "web_cooling" &&
        String(item.full_phrase || item.step1_ack || item.kind_reply || "").trim(),
    )
    .map((item, idx) => {
      const tags = Array.isArray(item.warmth_tags)
        ? item.warmth_tags.map((t: string) => String(t || "").trim()).filter(Boolean)
        : [];
      const temp = parseOptionalTemp(item.temp);
      return {
        id: String(item.id || `rep-v-${idx}`),
        kind: String(item.kind || "conflict_repair"),
        savedAt: formatDisplayTimestamp(item.savedAt),
        temp,
        tempLabel: temp === null ? "已降温" : `当时温度 ${temp} 分`,
        step1Ack: String(item.step1_ack || "").trim(),
        step2Separate: String(item.step2_separate || "").trim(),
        step3Next: String(item.step3_next || "").trim(),
        fullPhrase: String(item.full_phrase || item.kind_reply || "").trim(),
        warmthTags: tags,
        warmthNote: String(item.warmth_note || "").trim(),
      };
    });
}
