// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
// 养育完美主义六屏与四套交互微练（Figma 8vocq2yUvjQavYpaxGotPs · 717:6）本地状态与共享文案配置。

const STORAGE_KEYS = {
  selfCheck: "safehome:perfectionismSelfCheck",
  practiceLogs: "safehome:perfectionismPracticeLogs",
  latestThought: "safehome:perfectionismLatestThought",
  pieSnapshots: "safehome:perfectionismPieSnapshots",
  tonightPhrases: "safehome:tonightPhrases",
};

const SELF_CHECK_TILES = [
  { id: "pp_cell_05_rigid_must_list", label: "反复调整育儿计划和作息表", cardId: "pp_rule_to_guide" },
  { id: "pp_cell_04_homework_micro_correct", label: "纠结作业、饮食里的小细节", cardId: "pp_safe_micro_experiment" },
  { id: "pp_cell_03_bedtime_self_replay", label: "睡前总忍不住反复检查", cardId: "pp_inner_referee" },
  { id: "pp_cell_07_work_parenting_squeeze", label: "累到不行也不敢歇一会儿", cardId: "pp_value_basket" },
  { id: "pp_cell_02_public_crying_shame", label: "孩子一哭闹就慌着马上止住", cardId: "pp_six_part_slice" },
  { id: "pp_cell_09_family_handoff_fear", label: "不放心交给伴侣或老人带", cardId: "pp_safe_micro_experiment" },
  { id: "pp_cell_08_suppress_then_explode", label: "怕说不好，干脆回避深谈", cardId: "pp_conflict_repair_3step" },
  { id: "pp_cell_06_single_value_basket", label: "忙了一天，还怪自己陪得少", cardId: "pp_error_three_layers" },
  { id: "pp_cell_01_outcome_self_worth", label: "一次没忍住，就全盘否定自己", cardId: "pp_inner_referee" },
];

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

const SAFE_EXPERIMENT_OPTIONS = [
  { id: "wechat", label: "微信只检查一遍就发", worry: "担心漏字，对方觉得我不靠谱。" },
  { id: "livingroom", label: "客厅留一点乱，今晚不立刻收完", worry: "担心看着乱，像把生活搞砸了。" },
  { id: "meal", label: "便当或晚饭不摆盘，简单做两样", worry: "担心家人觉得我今天敷衍。" },
  { id: "stain", label: "衣服上留一点小污渍，不反复擦", worry: "担心别人觉得我邋遢。" },
  { id: "repair", label: "跟孩子说一句“刚才我急了”", worry: "担心孩子觉得我没威信。" },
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
  { id: "mother", label: "妈妈与养育", weight: 8, color: PIE_SLICE_COLORS[0] },
  { id: "work", label: "工作与事务", weight: 2, color: PIE_SLICE_COLORS[1] },
  { id: "rest", label: "身体与休息", weight: 1, color: PIE_SLICE_COLORS[3] },
];

const PIE_INITIAL_EASE = [
  { id: "mother", label: "妈妈与养育", weight: 4, color: PIE_SLICE_COLORS[0] },
  { id: "work", label: "工作与事务", weight: 2, color: PIE_SLICE_COLORS[1] },
  { id: "rest", label: "身体与休息", weight: 2, color: PIE_SLICE_COLORS[3] },
  { id: "self", label: "独处与兴趣", weight: 2, color: PIE_SLICE_COLORS[2] },
];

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
    explainerId: "pp-referee",
    title: "怎么给耳边的“育儿裁判”调小音量",
    duration: "约 1 分 15 秒",
    steps: "1. 先把脑子里责备自己的原话点按外化，移进“内在裁判”区，不急着反驳。\n2. 拖动音量滑轨从高处拧低（比如调到 3 格），也可以点“温和听一遍”放慢语气。\n3. 选一件安全小事或补一句具体情境，点保存立刻看回应。",
    stepsList: [
      "先把脑子里责备自己的原话点按外化，移进“内在裁判”区，不急着反驳。",
      "拖动音量滑轨把声音拧低（例如从 10 调到 3），可点“温和听一遍”感受语气变化。",
      "选一件低后果小事或补一句具体情境，保存后立刻收到三段即时回应。",
    ],
    vague: "今天很烦，又没做好。",
    concrete: "九点半催数学作业没忍住拔高声音，脑子里骂“我真没耐心”，外化后把音量拧到 3 格先缓了一口气。",
    prompt: "先点按把那句苛责外化放进裁判区，再拉低音量，在下方补一句具体情境。",
    dismissLabel: "已了解，开始调音",
  },
  pie: {
    explainerId: "pp-pie",
    title: "怎么触摸和切分自我价值饼图",
    duration: "约 1 分 10 秒",
    steps: "1. 在圆盘上直接点选或向外拖动一块扇区，感受单块偏大时整张圆盘的晃动。\n2. 切到“想松动一点”，点“切开新一块”留回休息或兴趣的位置，也可任选两块无缝合并命名。\n3. 在底部写一句你的观察，保存后立刻看到回应。",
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
    explainerId: "pp-experiment",
    title: "安全微瑕小实验怎么记最管用",
    duration: "约 1 分 20 秒",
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
    explainerId: "pp-up",
    title: "为什么先降温，再对自己说",
    duration: "约 1 分 30 秒",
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

function readStorage(key, fallback) {
  try {
    const val = wx.getStorageSync(key);
    return val === "" || val === undefined || val === null ? fallback : val;
  } catch (error) {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (error) {
    // 忽略本机存储限额异常，保证界面流程不中断。
  }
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
  const saved = readStorage(STORAGE_KEYS.selfCheck, null);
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
  writeStorage(STORAGE_KEYS.selfCheck, payload);
  return payload;
}

function loadLatestThought() {
  const saved = readStorage(STORAGE_KEYS.latestThought, "");
  return typeof saved === "string" && saved.trim()
    ? saved.trim()
    : "你又没忍住吼他，你根本不是个合格的妈妈。";
}

function saveLatestThought(text) {
  const cleaned = String(text || "").trim();
  if (cleaned) writeStorage(STORAGE_KEYS.latestThought, cleaned);
}

function loadPracticeLogs() {
  const saved = readStorage(STORAGE_KEYS.practiceLogs, null);
  return Array.isArray(saved) && saved.length ? saved : DEFAULT_PRACTICE_ENTRIES;
}

function appendPracticeLog(entry) {
  const existing = readStorage(STORAGE_KEYS.practiceLogs, null);
  const list = Array.isArray(existing) ? existing.slice(0, 9) : DEFAULT_PRACTICE_ENTRIES.slice();
  const record = {
    id: `pp-log-${Date.now()}`,
    dateLabel: formatMonthDay(new Date()),
    title: entry.title || "试了一个小的“不完美”",
    body: entry.body || "已经记下这一次尝试，晚些时候再看看实际发生了什么。",
    thought: entry.thought || "",
    volumeFrom: entry.volumeFrom,
    volumeTo: entry.volumeTo,
  };
  list.unshift(record);
  writeStorage(STORAGE_KEYS.practiceLogs, list);
  return record;
}

function resolveRecurringQuote() {
  const saved = readStorage(STORAGE_KEYS.practiceLogs, null);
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
  const saved = readStorage(STORAGE_KEYS.pieSnapshots, []);
  return Array.isArray(saved) ? saved : [];
}

function savePieSnapshot(entry) {
  const list = loadPieSnapshots().slice(0, 5);
  const item = {
    id: `pie-${Date.now()}`,
    dateLabel: formatMonthDay(new Date()),
    modeLabel: entry.modeLabel || "现在的分配",
    summary: entry.summary || "",
    note: entry.note || "",
  };
  list.unshift(item);
  writeStorage(STORAGE_KEYS.pieSnapshots, list);
  return list;
}

function loadTonightPhrases() {
  const saved = readStorage(STORAGE_KEYS.tonightPhrases, []);
  return Array.isArray(saved) ? saved : [];
}

function saveTonightPhrase(phrase) {
  const clean = String(phrase || "").trim();
  if (!clean) return loadTonightPhrases();
  const existing = loadTonightPhrases().filter((item) => item !== clean);
  const next = [clean, ...existing].slice(0, 8);
  writeStorage(STORAGE_KEYS.tonightPhrases, next);
  return next;
}

// 严格归一化为总和 = 100%（最大余数法 + 每块至少 1%）。
function normalizePieSlices(slices) {
  const source = Array.isArray(slices) && slices.length ? slices : PIE_INITIAL_NOW;
  const list = source.map((item, idx) => ({
    ...item,
    weight: Math.max(1, Number(item.weight) || 1),
    color: item.color || PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length],
  }));
  const totalWeight = list.reduce((sum, item) => sum + item.weight, 0) || 1;
  const exact = list.map((item) => (item.weight / totalWeight) * 100);
  const floors = exact.map((val) => Math.max(1, Math.floor(val)));
  let remaining = 100 - floors.reduce((sum, v) => sum + v, 0);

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
    while (remaining < 0 && idx < order.length * 4) {
      const target = order[idx % order.length].idx;
      if (floors[target] > 1) {
        floors[target] -= 1;
        remaining += 1;
      }
      idx += 1;
    }
  }

  return list.map((item, idx) => ({
    ...item,
    pct: floors[idx],
  }));
}

// 任选两块无缝合并为新一块并支持自定义命名，合并后总和仍严格 = 100%。
function mergePieSlices(slices, idA, idB, customLabel = "") {
  const list = Array.isArray(slices) ? slices.map((item) => ({ ...item })) : [];
  if (!idA || !idB || idA === idB || list.length < 2) {
    return { slices: normalizePieSlices(list), mergedId: "" };
  }
  const idxA = list.findIndex((item) => item.id === idA);
  const idxB = list.findIndex((item) => item.id === idB);
  if (idxA < 0 || idxB < 0) {
    return { slices: normalizePieSlices(list), mergedId: "" };
  }
  const firstIdx = Math.min(idxA, idxB);
  const sliceA = list[idxA];
  const sliceB = list[idxB];
  const mergedLabel = String(customLabel || "").trim() || `${sliceA.label}与${sliceB.label}`;
  const mergedId = `merged-${Date.now()}`;
  const combinedWeight = Math.min(20, (Number(sliceA.weight) || 1) + (Number(sliceB.weight) || 1));
  const mergedSlice = {
    id: mergedId,
    label: mergedLabel,
    weight: combinedWeight,
    color: sliceA.color || PIE_SLICE_COLORS[firstIdx % PIE_SLICE_COLORS.length],
  };
  const next = [];
  list.forEach((item, index) => {
    if (index === firstIdx) {
      next.push(mergedSlice);
    } else if (item.id !== idA && item.id !== idB) {
      next.push(item);
    }
  });
  return {
    slices: normalizePieSlices(next),
    mergedId,
  };
}

// 温和观察说明（绝不使用“健康/不健康”标签，也不给标准比例）。
function describePieBalance(slices, pulledSliceId) {
  const normalized = normalizePieSlices(slices);
  const largest = normalized.slice().sort((a, b) => b.pct - a.pct)[0] || null;
  const dominantOver70 = Boolean(largest && largest.pct > 70);
  const imbalanceHint = dominantOver70
    ? `「${largest.label}」目前占了 ${largest.pct}%。当单块超过七成时，这一处稍微有点风吹草动，整张圆盘都会跟着晃动；你可以试着点住它往外拉出看看，或者切开新一块分担一点。`
    : "";
  const pulled = normalized.find((item) => item.id === pulledSliceId) || null;
  const pulledSummary = pulled
    ? pulled.pct > 70
      ? `拉出「${pulled.label}」（${pulled.pct}%）时，它占去圆盘大半，一晃动就会牵动整张盘子。`
      : `拉出「${pulled.label}」（${pulled.pct}%）时，其余 ${100 - pulled.pct}% 仍在托着你接住日常起伏。`
    : "在圆盘上点选或向外拖动任意一块，感受每一块对整张盘子的牵动。";
  const compactSummary = normalized.map((item) => `${item.label} ${item.pct}%`).join(" · ");
  return {
    normalized,
    dominantOver70,
    dominantSlice: largest,
    imbalanceHint,
    pulledSummary,
    compactSummary,
  };
}

module.exports = {
  SELF_CHECK_TILES,
  FEATURED_CARDS_FALLBACK,
  MICRO_EXPERIMENT_OPTIONS,
  SAFE_EXPERIMENT_OPTIONS,
  PIE_PRESET_ROLES,
  PIE_SLICE_COLORS,
  PIE_INITIAL_NOW,
  PIE_INITIAL_EASE,
  BODY_TENSION_OPTIONS,
  GROUNDING_STEPS,
  WORKSHOP_GUIDES,
  DEFAULT_PRACTICE_ENTRIES,
  normalizePieSlices,
  mergePieSlices,
  describePieBalance,
  formatMonthDay,
  formatTwoWeekRange,
  loadSelfCheckSelection,
  saveSelfCheckSelection,
  loadLatestThought,
  saveLatestThought,
  loadPracticeLogs,
  appendPracticeLog,
  resolveRecurringQuote,
  loadPieSnapshots,
  savePieSnapshot,
  loadTonightPhrases,
  saveTonightPhrase,
};
