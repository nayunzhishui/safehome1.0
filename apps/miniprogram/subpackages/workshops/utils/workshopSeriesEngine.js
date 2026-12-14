// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
// 独立工坊分包领域引擎：五大核心工坊三阶深化（入门 / 深化 / 沉淀）纯函数与数据规整。

const pf = require("../../../utils/perfectionismFlow");
const ws = require("../../../utils/perfectionismWorkshops");

const TIER_OPTIONS = [
  { key: "l1", label: "入门" },
  { key: "l2", label: "深化" },
  { key: "l3", label: "沉淀" },
];

const WORKSHOP_CATALOG = [
  { key: "referee", shortLabel: "裁判", title: "内在裁判调音台", duration: 3, guideKey: "referee" },
  { key: "pie", shortLabel: "饼图", title: "自我价值饼图", duration: 4, guideKey: "pie" },
  { key: "experiment", shortLabel: "实验", title: "微瑕小实验", duration: 4, guideKey: "experiment" },
  { key: "up", shortLabel: "降温", title: "先降温，再对自己说", duration: 3, guideKey: "up" },
  { key: "phrases", shortLabel: "翻卡", title: "气话换法翻卡", duration: 3, guideKey: "referee" },
];

const BRIDGE_WORKSHOPS = [
  { key: "rule", shortLabel: "规则松动", url: "/pages/training-card/index?mode=perfectionism&workshop=rule" },
  { key: "bedtime", shortLabel: "合上今天", url: "/pages/training-card/index?mode=perfectionism&workshop=bedtime" },
];

const CORE_WORKSHOP_KEYS = new Set(WORKSHOP_CATALOG.map((item) => item.key));

function normalizeTierKey(raw) {
  const k = String(raw || "l1").trim().toLowerCase();
  return k === "l2" || k === "l3" ? k : "l1";
}

function resolveHubWorkshopRoute(rawWorkshop) {
  const raw = String(rawWorkshop || "referee").trim().toLowerCase();
  if (raw === "rule" || raw === "rule_to_guide" || raw === "error_layers") {
    const suffix = raw === "error_layers" ? "error_layers" : "rule";
    return { mode: "bridge", workshop: "rule", url: `/pages/training-card/index?mode=perfectionism&workshop=${suffix}` };
  }
  if (raw === "bedtime" || raw === "sleep_close" || raw === "close_today") {
    return { mode: "bridge", workshop: "bedtime", url: "/pages/training-card/index?mode=perfectionism&workshop=bedtime" };
  }
  if (raw === "cooling") return { mode: "hub", workshop: "up", url: "" };
  if (raw === "phrase" || raw === "phrases" || raw === "swap") return { mode: "hub", workshop: "phrases", url: "" };
  const mapped = CORE_WORKSHOP_KEYS.has(raw) ? raw : "referee";
  return { mode: "hub", workshop: mapped, url: "" };
}

function getWorkshopMeta(key) {
  return WORKSHOP_CATALOG.find((item) => item.key === key) || WORKSHOP_CATALOG[0];
}

function formatDateIso(date) {
  const d = date instanceof Date ? date : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toSafeCount(val) {
  const n = Number(val);
  return typeof val !== "boolean" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function bumpWorkshopMastery(map, workshopKey, tierKey, nowDate) {
  const wKey = String(workshopKey || "referee").trim();
  const tKey = normalizeTierKey(tierKey);
  const baseMap = pf.mergeWorkshopMastery(map, null);
  const prev = baseMap[wKey] && typeof baseMap[wKey] === "object" ? { ...baseMap[wKey] } : {};
  const nextEntry = {
    ...prev,
    l1: toSafeCount(prev.l1),
    l2: toSafeCount(prev.l2),
    l3: toSafeCount(prev.l3),
  };
  nextEntry[tKey] += 1;
  nextEntry.count = Math.max(toSafeCount(prev.count) + 1, nextEntry.l1 + nextEntry.l2 + nextEntry.l3);
  nextEntry.last_at = formatDateIso(nowDate);
  const masteryMap = { ...baseMap, [wKey]: nextEntry };
  const summary = formatMasterySummary(masteryMap, wKey);
  return { masteryMap, entry: nextEntry, summary };
}

function formatMasterySummary(map, workshopKey) {
  const baseMap = pf.mergeWorkshopMastery(map, null);
  const e = baseMap[workshopKey] || {};
  const l1 = toSafeCount(e.l1);
  const l2 = toSafeCount(e.l2);
  const l3 = toSafeCount(e.l3);
  const total = Math.max(toSafeCount(e.count), l1 + l2 + l3);
  const parts = [];
  if (l1 > 0) parts.push(`入门 ${l1} 次`);
  if (l2 > 0) parts.push(`深化 ${l2} 次`);
  if (l3 > 0) parts.push(`沉淀 ${l3} 次`);
  return {
    total,
    l1,
    l2,
    l3,
    lastAt: String(e.last_at || e.last_used_at || ""),
    badgeText: total > 0 ? `已记 ${total} 次` : "轻起步",
    detailText: parts.length ? parts.join(" / ") : "三个层级均可随时自由切换",
  };
}

/* ==================== 工坊 1：自我价值饼图（E-140） ==================== */

const PIE_BASELINE_TEMPLATES = [
  {
    id: "tight",
    label: "紧绷现状",
    slices: [
      { id: "mother", label: "养育与陪伴", weight: 72, pct: 72, color: pf.PIE_SLICE_COLORS[0] },
      { id: "work", label: "工作与事务", weight: 18, pct: 18, color: pf.PIE_SLICE_COLORS[1] },
      { id: "rest", label: "身体与休息", weight: 10, pct: 10, color: pf.PIE_SLICE_COLORS[3] },
    ],
  },
  {
    id: "breathe",
    label: "留出喘息示例",
    slices: [
      { id: "mother", label: "养育与陪伴", weight: 40, pct: 40, color: pf.PIE_SLICE_COLORS[0] },
      { id: "work", label: "工作与事务", weight: 20, pct: 20, color: pf.PIE_SLICE_COLORS[1] },
      { id: "rest", label: "身体与休息", weight: 18, pct: 18, color: pf.PIE_SLICE_COLORS[3] },
      { id: "partner", label: "伴侣与亲密", weight: 12, pct: 12, color: pf.PIE_SLICE_COLORS[4] },
      { id: "hobby", label: "独处喘息", weight: 10, pct: 10, color: pf.PIE_SLICE_COLORS[2] },
    ],
  },
];

function describePieTierObservation(slices, pulledSliceId) {
  const normalized = pf.normalizePieSlices(slices);
  const largest = normalized.slice().sort((a, b) => b.pct - a.pct)[0] || null;
  const focus = normalized.find((item) => item.id === pulledSliceId) || largest;
  if (!focus) {
    return {
      tier: "balanced",
      focusLabel: "",
      focusPct: 0,
      text: "点选或拖动任意一块，感受怎样的排布让你今天喘得过气。",
    };
  }
  const restPct = Math.max(0, 100 - focus.pct);
  const otherCount = Math.max(0, normalized.length - 1);
  if (focus.pct >= 60) {
    return {
      tier: "concentrated",
      focusLabel: focus.label,
      focusPct: focus.pct,
      text: `当超过六成的分量集中在「${focus.label}」（${focus.pct}%）时，这里哪怕出现一点小波动，就容易牵动一整天的心情。试着切出 5% 到 10% 给休息或自己，不是少爱孩子，而是多加几根撑住自己的支点。`,
    };
  }
  if (focus.pct >= 40) {
    return {
      tier: "moderate",
      focusLabel: focus.label,
      focusPct: focus.pct,
      text: `「${focus.label}」目前占了 ${focus.pct}%，其余 ${restPct}% 分布在另外 ${otherCount} 块。如果今天这里有点小起伏，可以看看另外几块能不能先替你托一下底。`,
    };
  }
  return {
    tier: "distributed",
    focusLabel: focus.label,
    focusPct: focus.pct,
    text: `目前你的生活重心分布在 ${normalized.length} 块支点上，「${focus.label}」占 ${focus.pct}%。保留这份多元支点，心里往往会稳当很多。`,
  };
}

function isParentingRoleSlice(slice) {
  if (!slice) return false;
  if (slice.id === "mother") return true;
  return /养育|育儿|陪娃|妈妈|父母角色/.test(String(slice.label || ""));
}

const PIE_MICRO_BUDGET_PRESETS = {
  rest: ["泡一杯热茶安静坐满 15 分钟，不看消息也不催人", "躺平听一首舒缓纯音乐，让肩颈彻底放下来", "提前 15 分钟洗漱泡脚，把灯调暗休息"],
  alone: ["去楼下慢走 15 分钟，只看树影和风", "关上门独处 15 分钟，随手翻几页喜欢的杂书", "找一个安静角落涂鸦或写几行和带娃无关的随笔"],
  work: ["专注做完一件只属于自己节奏的小事务，不频繁切屏", "花 15 分钟读一篇自己感兴趣的专业文章"],
  friend: ["给许久没聊的好朋友发一条轻松语音，不聊孩子", "约朋友下周喝杯咖啡，先敲定一个半小时空档"],
  hobby: ["听两首自己喜欢的歌或看一集轻松短片", "摆弄花草、烘焙或做一件纯粹取悦自己的小事"],
  default: ["留出完整 15 分钟做一件只为了自己舒服的小事", "泡杯热饮放空 15 分钟，把手机静音放一旁"],
};

const PIE_MICRO_BUDGET_DAYS = ["今晚睡前", "明早出门前", "明天午休", "本周六下午", "本周日早晨"];

const PIE_PAPER_TIME_SLOTS = [
  { day: "今晚睡前", shortDay: "今晚", slot: "睡前", note: "合上今天前留一口气" },
  { day: "明早出门前", shortDay: "明早", slot: "出门前", note: "醒来先给自己十五分" },
  { day: "明天午休", shortDay: "明天", slot: "午休", note: "白天中段轻停一拍" },
  { day: "本周六下午", shortDay: "周六", slot: "下午", note: "周末安顿自己片刻" },
  { day: "本周日早晨", shortDay: "周日", slot: "早晨", note: "新一周前的松弛留白" },
];

function getMicroBudgetSuggestionsForRole(roleLabel) {
  const label = String(roleLabel || "");
  if (/身体|休息|睡/.test(label)) return PIE_MICRO_BUDGET_PRESETS.rest.slice();
  if (/独处|喘息/.test(label)) return PIE_MICRO_BUDGET_PRESETS.alone.slice();
  if (/职场|工作|专业|学习/.test(label)) return PIE_MICRO_BUDGET_PRESETS.work.slice();
  if (/朋友|人际|社交|伴侣/.test(label)) return PIE_MICRO_BUDGET_PRESETS.friend.slice();
  if (/兴趣|爱好/.test(label)) return PIE_MICRO_BUDGET_PRESETS.hobby.slice();
  return PIE_MICRO_BUDGET_PRESETS.default.slice();
}

function extractNonParentingCandidates(nowSlices, easeSlices, easeEdited) {
  const nowNorm = pf.normalizePieSlices(nowSlices);
  const easeNorm = easeEdited ? pf.normalizePieSlices(easeSlices) : nowNorm;
  const nowMap = {};
  nowNorm.forEach((s) => { nowMap[s.label] = s.pct; });

  const candidates = easeNorm
    .filter((s) => !isParentingRoleSlice(s))
    .map((s) => {
      const prevPct = nowMap[s.label] || 0;
      const delta = s.pct - prevPct;
      return {
        id: s.id,
        label: s.label,
        pct: s.pct,
        delta,
        deltaLabel: easeEdited && delta > 0 ? `调大 +${delta}%` : (easeEdited && prevPct === 0 ? `新切出 ${s.pct}%` : `当前 ${s.pct}%`),
      };
    })
    .sort((a, b) => b.delta - a.delta || b.pct - a.pct);

  if (candidates.length) return candidates;
  return [{ id: "rest-default", label: "身体与休息", pct: 15, delta: 0, deltaLabel: "推荐起点" }];
}

function buildPieMicroBudgetAnchor({ role = "", activity = "", dayLabel = "" } = {}) {
  const r = String(role || "").trim();
  const a = String(activity || "").trim();
  const d = String(dayLabel || "本周内").trim();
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

function parsePieSummaryToWeights(summary) {
  const text = String(summary || "").trim();
  if (!text) return [];
  const items = [];
  const seen = new Set();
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
        color: pf.PIE_SLICE_COLORS[items.length % pf.PIE_SLICE_COLORS.length],
      });
    }
  });
  return items;
}

function buildPieSnapshotComparison(snapshots, baseIndex, latestIndex = 0) {
  const list = (Array.isArray(snapshots) ? snapshots : [])
    .filter((item) => item && typeof item === "object" && String(item.summary || "").trim())
    .map((item, idx) => ({
      id: String(item.id || `snap-${idx}`),
      dateLabel: String(item.dateLabel || item.savedAt || item.saved_at || `第 ${idx + 1} 次`),
      modeLabel: String(item.modeLabel || item.mode_label || "现在的分配"),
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
      headline: list.length === 1
        ? "已留存 1 张价值饼图快照；隔几天再保存一张，这里会自动生成跨期对照。"
        : "先在「入门」里保存一张此刻的价值饼图，后续再记一次即可看见松动轨迹。",
    };
  }

  const safeLatestIdx = Math.max(0, Math.min(list.length - 1, Number(latestIndex) || 0));
  const defaultBaseIdx = safeLatestIdx === list.length - 1 ? 0 : list.length - 1;
  let safeBaseIdx = baseIndex === undefined || baseIndex === null
    ? defaultBaseIdx
    : Math.max(0, Math.min(list.length - 1, Number(baseIndex)));
  if (safeBaseIdx === safeLatestIdx) {
    safeBaseIdx = safeLatestIdx === 0 ? 1 : 0;
  }

  const baseline = list[safeBaseIdx];
  const latest = list[safeLatestIdx];
  const baseMap = {};
  const latestMap = {};
  const labels = [];
  baseline.slices.forEach((s) => {
    baseMap[s.label] = s.pct;
    if (!labels.includes(s.label)) labels.push(s.label);
  });
  latest.slices.forEach((s) => {
    latestMap[s.label] = s.pct;
    if (!labels.includes(s.label)) labels.push(s.label);
  });

  const deltas = labels.map((label) => {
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

  const moved = deltas.filter((d) => d.delta !== 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const headline = moved.length
    ? moved.slice(0, 2).map((d) => `「${d.label}」${d.basePct}% -> ${d.latestPct}%（${d.deltaText}）`).join("，")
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

/* ==================== 工坊 2：内在裁判调音台（E-141） ==================== */

const REFEREE_PRESET_OPTIONS = [
  { label: "吼完自责", quote: "刚才又没忍住发火，我根本带不好孩子。" },
  { label: "作业盯不好", quote: "别家都能安排妥当，就我连作业都盯不住。" },
  { label: "怕耽误孩子", quote: "今天又多玩了半小时，再松一点肯定掉队。" },
  { label: "家务没顾全", quote: "晚饭凑合、屋子没收利索，今天又全白忙了。" },
  { label: "班群比较慌", quote: "别人都在加练进度，我什么都没跟上太不称职。" },
  { label: "嫌自己不稳", quote: "明明懂道理还管不住脾气，我真是一点长进没有。" },
];

const REFEREE_KIND_REPLY_OPTIONS = [
  {
    id: "separate",
    title: "把这一次和整个人分开",
    text: "刚才确实急了一下，那是今天太累了，不代表我不够用心。",
  },
  {
    id: "background",
    title: "让它退成背景音",
    text: "这句苛责还在响，但此刻不用它替我做决定，我先缓一口气。",
  },
  {
    id: "worry_space",
    title: "看见担心，留出余地",
    text: "我知道你在怕孩子吃亏；等平静一点，我再去补一句温和的话就好。",
  },
  {
    id: "seven_points",
    title: "允许今天做到七分",
    text: "今天没把每件事都顾全，但我已经尽力撑了一整天，先歇十分钟。",
  },
];

const CFT_WORRY_PRESETS = [
  "怕孩子以后吃亏或被落下",
  "怕别人觉得我没把家里照顾周全",
  "怕一旦放松整盘秩序就全乱了",
  "怕刚才急躁的语气伤到了孩子",
];

const CFT_THANK_PRESETS = [
  "谢谢你一直在替我守着这份用心，我听见你的着急了",
  "我知道你是想帮我提前避坑，不是故意要压垮我",
  "辛苦你每天绷紧神经提醒我，但我现在需要换一种轻一点的方式",
];

const CFT_DECISION_PRESETS = [
  "今晚先按七分收尾，让我和孩子都能喘口气",
  "先去喝口温水降半度，等平稳一点再温和跟孩子沟通",
  "把没做完的小事留到明早，今晚先把关系和睡眠护住",
];

function buildCftProtectiveResponse({ worry = "", thanks = "", decision = "" } = {}) {
  const w = String(worry || "").trim().replace(/[。！？!?]+$/, "");
  const t = String(thanks || "").trim().replace(/[。！？!?]+$/, "");
  const d = String(decision || "").trim().replace(/[。！？!?]+$/, "");
  if (!w && !t && !d) return "";
  const parts = [];
  if (w) parts.push(`我听懂你其实是在替我担心：${w}`);
  if (t) parts.push(t);
  if (d) parts.push(`我现在温和决定：${d}`);
  return `${parts.join("。")}。`;
}

const CRITIC_THEME_RULES = [
  { key: "anger", label: "发火与情绪失控自责", re: /发火|吼|脾气|急|没忍住|语气|凶|大声/ },
  { key: "study", label: "作业与学业进度焦虑", re: /作业|错题|掉队|成绩|考|盯|学习|加练/ },
  { key: "compare", label: "同龄比较与落差心慌", re: /别家|别人|班群|比较|落后|跟不上/ },
  { key: "chores", label: "家务与面面俱到压力", re: /家务|晚饭|屋子|安排|顾全|白忙|妥当/ },
  { key: "worth", label: "自我否定与“不合格”标签", re: /合格|称职|不好|长进|搞砸|失败|差劲/ },
  { key: "time", label: "时间与作息紧绷", re: /晚|睡|磨蹭|拖|半小时|来不及|几点/ },
];

const CRITIC_THEME_FALLBACK_REPLIES = {
  anger: "刚才确实急了一下，那是今天电量见底了，不代表我不够用心。",
  study: "今晚先把最关键的一两处看稳就好，留出余地明天还能继续。",
  compare: "别家的节奏只是局部切片，我按自家孩子的步幅走就够稳了。",
  chores: "今天没把每件事都顾全，但我已经撑了一整天，先歇十分钟。",
  worth: "把这一件小起伏和整个人分开看，我本来就很在意家里和孩子。",
  time: "时间紧绷时先降半度速度，护住彼此的状态比赶完清单更重要。",
  other: "谢谢你提醒我在意这件事，现在我先缓一口气，按温和一步来。",
};

function summarizeRecurringCriticThemes(rewrites) {
  const list = (Array.isArray(rewrites) ? rewrites : [])
    .filter((item) => item && typeof item === "object" && (String(item.quote || "").trim() || String(item.reply || "").trim()));
  if (!list.length) {
    return {
      totalCount: 0,
      avgVolume: 0,
      lowVolumeCount: 0,
      themes: [],
      insightText: "在「入门」或「深化」记下几次调音后，这里会帮你认出最常冒头的苛责老套路。",
    };
  }
  const counts = {};
  const samples = {};
  const replies = {};
  const volSums = {};
  let volSum = 0;
  let lowVolumeCount = 0;
  list.forEach((item) => {
    const v = Math.max(0, Math.min(10, Math.round(Number(item.volume ?? 4) || 0)));
    volSum += v;
    if (v <= 3) lowVolumeCount += 1;
    const text = `${item.quote || ""} ${item.note || ""}`;
    const replyText = String(item.reply || "").trim();
    let matchedAny = false;
    CRITIC_THEME_RULES.forEach((rule) => {
      if (rule.re.test(text)) {
        matchedAny = true;
        counts[rule.key] = (counts[rule.key] || 0) + 1;
        volSums[rule.key] = (volSums[rule.key] || 0) + v;
        if (!samples[rule.key] && item.quote) samples[rule.key] = String(item.quote).trim();
        if (!replies[rule.key] && replyText) replies[rule.key] = replyText;
      }
    });
    if (!matchedAny) {
      counts.other = (counts.other || 0) + 1;
      volSums.other = (volSums.other || 0) + v;
      if (!samples.other && item.quote) samples.other = String(item.quote).trim();
      if (!replies.other && replyText) replies.other = replyText;
    }
  });

  const labelMap = { other: "日常紧绷提醒" };
  CRITIC_THEME_RULES.forEach((r) => { labelMap[r.key] = r.label; });
  const themes = Object.keys(counts)
    .map((key) => ({
      key,
      label: labelMap[key] || "日常紧绷提醒",
      count: counts[key],
      sampleQuote: samples[key] || "",
      sampleReply: replies[key] || CRITIC_THEME_FALLBACK_REPLIES[key] || CRITIC_THEME_FALLBACK_REPLIES.other,
      avgThemeVolume: Number(((volSums[key] || 0) / Math.max(1, counts[key])).toFixed(1)),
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

/* ==================== 工坊 3：微瑕小实验（E-140） ==================== */

const W13_SAFE_EXPERIMENTS = [
  { id: "homework_neat", label: "今晚作业不逐字帮擦重写", worry: "字写得不够工整，老师会觉得家长没认真盯。" },
  { id: "weekend_blank", label: "周末留一小时空白，不安排加练", worry: "少练这一小时，会被同班孩子拉开差距。" },
  { id: "meal", label: "晚饭或便当不摆盘，简单做两样", worry: "家人会觉得我今天敷衍、没照顾好大家。" },
  { id: "livingroom", label: "客厅留一点乱，今晚先不收完", worry: "家里不整齐，看着就像我把生活搞砸了。" },
  { id: "wechat", label: "家长群接龙晚回半小时，不反复道歉", worry: "回复慢了半拍，老师和家长会觉得我不上心。" },
  { id: "stain", label: "错题留一两道明早再改，今晚准点睡", worry: "今晚不全部订正完，明天上课肯定跟不上。" },
];

const EXPERIMENT_E140_PRINCIPLE = "试完如果还带 2 到 3 分紧张也算成功，重点是亲眼核对真实后果，而不是追求全程毫无波澜。";

const EXPERIMENT_LADDER_DATA = {
  mild: {
    band: "mild",
    label: "轻度 2 到 3 分",
    rangeLabel: "不安感 2–3 分",
    byStage: {
      all: [
        { id: "lad_m_all_1", label: "给朋友发消息只核对一遍就发出，不反复重读", worry: "漏了一个标点或错字，对方觉得我粗心。", defaultSeverity: 3, defaultDistress: 3 },
        { id: "lad_m_all_2", label: "客厅沙发靠垫今晚随手放好，不逐个摆齐", worry: "看着不整齐，心里发毛像事情没做完。", defaultSeverity: 2, defaultDistress: 3 },
        { id: "lad_m_all_3", label: "晚饭照常营养搭配，只省去精致摆盘", worry: "家人会觉得今天凑合、不够用心。", defaultSeverity: 3, defaultDistress: 2 },
      ],
      preschool: [
        { id: "lad_m_pre_1", label: "玩具收进大筐即可，今晚不按颜色大小分类", worry: "不分类归位，孩子以后会养成邋遢习惯。", defaultSeverity: 3, defaultDistress: 3 },
        { id: "lad_m_pre_2", label: "亲子涂鸦画出边框时，不擦掉重画", worry: "画得不整齐，这次陪伴就没做好。", defaultSeverity: 2, defaultDistress: 2 },
      ],
      primary: [
        { id: "lad_m_pri_1", label: "日常练习本容许两处不够工整的字，不擦掉重写", worry: "老师看到字不够漂亮，觉得家长没盯紧。", defaultSeverity: 3, defaultDistress: 3 },
        { id: "lad_m_pri_2", label: "随手记的晚间清单有涂改，不重新誊写", worry: "清单乱糟糟，像把生活也弄乱了。", defaultSeverity: 2, defaultDistress: 2 },
      ],
      teen: [
        { id: "lad_m_teen_1", label: "给孩子发一句日常关心，不反复润色措辞", worry: "话不够巧妙，孩子会不回或者冷场。", defaultSeverity: 3, defaultDistress: 3 },
        { id: "lad_m_teen_2", label: "孩子书桌上的摆件按他喜欢的方式放，不替他对齐", worry: "桌面乱会影响他专注和状态。", defaultSeverity: 3, defaultDistress: 3 },
      ],
    },
  },
  moderate: {
    band: "moderate",
    label: "中度 4 到 6 分",
    rangeLabel: "不安感 4–6 分",
    byStage: {
      all: [
        { id: "lad_d_all_1", label: "家长群非紧急接龙晚回半小时，回复时不反复道歉", worry: "回晚了显得不上心，老师和其他家长会多想。", defaultSeverity: 5, defaultDistress: 5 },
        { id: "lad_d_all_2", label: "晚饭少做一个菜，给自己省下二十分钟喘息", worry: "家人觉得我懈怠了，没把大家照顾周全。", defaultSeverity: 4, defaultDistress: 5 },
        { id: "lad_d_all_3", label: "把一项日常带娃琐事交给伴侣或家人，按对方节奏做完", worry: "对方做得没我细致，中途会出岔子要返工。", defaultSeverity: 6, defaultDistress: 6 },
      ],
      preschool: [
        { id: "lad_d_pre_1", label: "出门让孩子穿自己选的混搭衣服，不反复劝换", worry: "路上遇到熟人，别人觉得我没把孩子打理好。", defaultSeverity: 5, defaultDistress: 5 },
        { id: "lad_d_pre_2", label: "今晚绘本顺着孩子翻的两页聊完就收尾，不硬读整本", worry: "没按表读完，耽误了亲子阅读节奏。", defaultSeverity: 4, defaultDistress: 5 },
      ],
      primary: [
        { id: "lad_d_pri_1", label: "错题留一两道明早再改，今晚准点合上本子睡觉", worry: "今晚没全部清零，明天上课会跟不上。", defaultSeverity: 6, defaultDistress: 6 },
        { id: "lad_d_pri_2", label: "只提醒一次整理书包，不二次开包逐件复查非必需文具", worry: "明天漏带普通文具，老师会怪家长不负责。", defaultSeverity: 5, defaultDistress: 5 },
      ],
      teen: [
        { id: "lad_d_teen_1", label: "留出一顿完全不谈成绩和排名的晚饭，只聊日常", worry: "不趁吃饭敲警钟，孩子会彻底松懈。", defaultSeverity: 5, defaultDistress: 6 },
        { id: "lad_d_teen_2", label: "周末留出一小时彻底空白，不安排任何加练或复盘", worry: "少抓这一小时，升学进度会被拉开差距。", defaultSeverity: 6, defaultDistress: 5 },
      ],
    },
  },
};

function getExperimentLadderByStage(stageId, band = "mild") {
  const safeBand = band === "moderate" ? "moderate" : "mild";
  const cfg = EXPERIMENT_LADDER_DATA[safeBand];
  const st = cfg.byStage[stageId] ? stageId : "all";
  return {
    band: cfg.band,
    label: cfg.label,
    rangeLabel: cfg.rangeLabel,
    principle: EXPERIMENT_E140_PRINCIPLE,
    items: cfg.byStage[st].map((item) => ({ ...item })),
  };
}

function summarizeExperimentExpectancyGap(logs) {
  const expLogs = (Array.isArray(logs) ? logs : [])
    .filter((item) => item && item.kind === "experiment")
    .map(ws.normalizeExperimentEntry);

  const completed = expLogs.filter((item) => item.afterRecorded);
  const pending = expLogs.filter((item) => !item.afterRecorded);
  const round1 = (sum, cnt) => (cnt > 0 ? Number((sum / cnt).toFixed(1)) : null);

  const avgExpectedSeverity = round1(expLogs.reduce((acc, i) => acc + i.expectedSeverity, 0), expLogs.length);
  const avgExpectedDistress = round1(expLogs.reduce((acc, i) => acc + i.expectedDistress, 0), expLogs.length);
  const avgActualSeverity = round1(completed.reduce((acc, i) => acc + i.actualSeverity, 0), completed.length);
  const avgActualDistress = round1(completed.reduce((acc, i) => acc + i.actualDistress, 0), completed.length);
  const avgSeverityDrop = round1(completed.reduce((acc, i) => acc + (i.expectedSeverity - i.actualSeverity), 0), completed.length);
  const avgDistressDrop = round1(completed.reduce((acc, i) => acc + (i.expectedDistress - i.actualDistress), 0), completed.length);

  let summaryText = "先立下并补记 1 次低后果微瑕小实验，这里会自动替你汇总「预计 vs 实际」的真实落差。";
  if (completed.length > 0) {
    summaryText = `已完成 ${completed.length} 次现实核对：实际后果平均 ${avgActualSeverity} / 10（比预计轻了 ${avgSeverityDrop} 分），实际难受平均 ${avgActualDistress} / 10（比预计轻了 ${avgDistressDrop} 分）。`;
  } else if (pending.length > 0) {
    summaryText = `你有 ${pending.length} 条实验等待补记事后结果；点下方条目即可直接回到表单填上真实发生的情况。`;
  }

  return {
    totalCount: expLogs.length,
    completedCount: completed.length,
    pendingCount: pending.length,
    avgExpectedSeverity,
    avgActualSeverity,
    avgSeverityDrop,
    avgExpectedDistress,
    avgActualDistress,
    avgDistressDrop,
    summaryText,
    pendingItems: pending.slice(0, 6).map((item) => ({
      id: item.id,
      title: item.title,
      dateLabel: item.dateLabel || "近期",
      expectedSeverity: item.expectedSeverity,
      expectedDistress: item.expectedDistress,
      worryText: item.worryText || "尚未填写",
    })),
    completedItems: completed.slice(0, 6).map((item) => {
      const severityGap = item.expectedSeverity - item.actualSeverity;
      const distressGap = item.expectedDistress - item.actualDistress;
      const expSevPos = Math.max(0, Math.min(100, item.expectedSeverity * 10));
      const actSevPos = Math.max(0, Math.min(100, item.actualSeverity * 10));
      return {
        id: item.id,
        title: item.title,
        dateLabel: item.dateLabel || "近期",
        expectedSeverity: item.expectedSeverity,
        actualSeverity: item.actualSeverity,
        severityGap,
        expectedDistress: item.expectedDistress,
        actualDistress: item.actualDistress,
        distressGap,
        worryText: item.worryText || "",
        actualText: item.actualText || "",
        expectedSeverityPos: expSevPos,
        actualSeverityPos: actSevPos,
        dropSpanLeft: Math.min(expSevPos, actSevPos),
        dropSpanWidth: Math.max(2, Math.abs(expSevPos - actSevPos)),
        severityDropLabel: severityGap > 0
          ? `轻了 ${severityGap} 分`
          : severityGap === 0
            ? "与预计持平"
            : `重了 ${Math.abs(severityGap)} 分`,
        distressDropLabel: distressGap > 0
          ? `难受少 ${distressGap} 分`
          : distressGap === 0
            ? "难受持平"
            : `难受多 ${Math.abs(distressGap)} 分`,
      };
    }),
  };
}

/* ==================== 工坊 4：先降温再对自己说（E-141） ==================== */

const COMMON_HUMANITY_CHIPS = [
  { id: "drain", label: "带娃耗竭", text: "很多正在带娃的家长，累到傍晚也会绷不住。" },
  { id: "squeeze", label: "两头承压", text: "工作和家务两头压过来时，换作谁都会有电量见底的时候。" },
  { id: "homework", label: "盯作业急火", text: "辅导作业时突然心慌发火，是很多家长都会卡住的共同时刻。" },
];

const FRIEND_COMFORT_PRESETS = [
  { id: "whole_day", label: "撑了一整天", text: "你今天已经撑了一整天了，刚才急了一下，不代表你不够用心。" },
  { id: "anyone", label: "谁都会绷不住", text: "换作谁连着忙工作又盯作业都会绷不住，先歇五分钟再说。" },
  { id: "rest_tonight", label: "今晚先放过自己", text: "这一件没顾全真的没关系，你已经为家里操心够多了，今晚早点歇。" },
];

function flipFriendSentenceToSelf(raw) {
  const text = String(raw || "").trim();
  if (!text) return "我今天已经撑了很久了，刚才绷紧一下不代表我不够用心，先给自己缓一口气。";
  return text
    .replace(/换作谁/g, "很多正在带娃的家长遇到这样")
    .replace(/你别再/g, "我不用再")
    .replace(/你别/g, "我不用")
    .replace(/你不要/g, "我不用")
    .replace(/你先别/g, "我先不用")
    .replace(/你完全可以/g, "我完全允许自己")
    .replace(/你可以/g, "我允许自己")
    .replace(/你已经/g, "我已经")
    .replace(/你/g, "我")
    .replace(/她|他/g, "我自己");
}

const BRAKE_SIGNAL_OPTIONS = [
  "喉咙发紧、说话语速突然加快",
  "胸口发闷、忍不住想拔高嗓门",
  "肩颈端起僵硬、眉头锁紧",
  "手忍不住伸过去替孩子擦掉重写",
  "太阳穴发胀、心里冒出“怎么又这样”",
  "胃部发沉、觉得今晚全要失控",
];

const BRAKE_ACTION_OPTIONS = [
  "先退后半步喝一口温水，默数三秒再开口",
  "把手从作业本拿开，垂下肩膀拉长呼气 6 秒",
  "轻声说“我先去阳台透两分钟气”，暂时离开书桌",
  "双脚踩实地面十秒，把注意力放回脚底支撑感",
];

const BRAKE_PLAN_B_OPTIONS = [
  "如果已经冲口说出重话，立刻停住并说“我太急了，先歇三分钟”",
  "请身边家人临时接手十分钟，先照顾好自己的呼吸",
];

const UP_BODY_HOTSPOTS = [
  {
    id: "temple",
    label: "太阳穴跳",
    region: "头部",
    topPct: 14,
    leftPct: 50,
    signal: "太阳穴发胀、心里冒出“怎么又这样”",
    action: "先退后半步喝一口温水，默数三秒再开口",
  },
  {
    id: "shoulder",
    label: "肩颈发紧",
    region: "肩颈",
    topPct: 30,
    leftPct: 30,
    signal: "肩颈端起僵硬、眉头锁紧",
    action: "把手从作业本拿开，垂下肩膀拉长呼气 6 秒",
  },
  {
    id: "chest",
    label: "胸口发闷",
    region: "胸口",
    topPct: 44,
    leftPct: 50,
    signal: "胸口发闷、忍不住想拔高嗓门",
    action: "轻声说“我先去阳台透两分钟气”，暂时离开书桌",
  },
  {
    id: "palm",
    label: "手掌冒汗",
    region: "双手",
    topPct: 58,
    leftPct: 76,
    signal: "手忍不住伸过去替孩子擦掉重写",
    action: "把手从作业本拿开，垂下肩膀拉长呼气 6 秒",
  },
  {
    id: "stomach",
    label: "胃部发紧",
    region: "腹部",
    topPct: 62,
    leftPct: 50,
    signal: "胃部发沉、觉得今晚全要失控",
    action: "双脚踩实地面十秒，把注意力放回脚底支撑感",
  },
];

function findBodyHotspotBySignal(signalText) {
  const s = String(signalText || "");
  if (/太阳穴|头|脑/.test(s)) return "temple";
  if (/肩|颈|眉/.test(s)) return "shoulder";
  if (/胸|喉咙|嗓/.test(s)) return "chest";
  if (/手|擦/.test(s)) return "palm";
  if (/胃|腹/.test(s)) return "stomach";
  return "";
}

function buildBodyBrakeAnchor({ signal = "", action = "", planB = "" } = {}) {
  const s = String(signal || "").trim();
  const a = String(action || "").trim();
  const p = String(planB || "").trim();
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

function buildPersonalSoothingLibrary(coolDownNotes, pinnedId = "") {
  const seen = new Set();
  const items = [];
  (Array.isArray(coolDownNotes) ? coolDownNotes : []).forEach((note, idx) => {
    if (!note || typeof note !== "object") return;
    const text = String(note.self_kind || "").trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    const id = String(note.id || `soothe-${idx}`);
    items.push({
      id,
      text,
      savedAt: String(note.savedAt || note.saved_at || "近期"),
      temp: Number.isFinite(Number(note.temp)) ? Math.round(Number(note.temp)) : 6,
      isPinned: Boolean(pinnedId && pinnedId === id),
    });
  });
  items.sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  return items;
}

/* ==================== 工坊 5：气话换法翻卡（E-141 & E-007） ==================== */

const FALLBACK_PHRASE_SCENES = [
  {
    scene: "作业拖延",
    heading: "作业场景",
    action_tip: "站离书桌一步远，手别按在练习册上，音量压到平时说话的七成。",
    reply_guides: [
      { trigger: "若孩子翻白眼说“你别管我”", reply: "稳住 3 秒接：“行，这二十分钟我不进来打扰，需要查题或喝水叫我。”转身带门。" },
      { trigger: "若孩子闷头一声不吭", reply: "稳住 3 秒接：“看着是真卡住了，先喝两口温水歇五分钟，咱们回来只看最简单那一问。”" },
    ],
  },
  {
    scene: "睡前冲突",
    heading: "睡前场景",
    action_tip: "提前 15 分钟把客厅大灯换成暖黄小灯，大人先把自己的手机插上客厅充电线。",
    reply_guides: [
      { trigger: "若孩子喊“我根本不困睡不着”", reply: "接：“青春期确实容易晚点才有困意，不用硬逼自己秒睡，关了大灯闭眼歇着就行。”" },
    ],
  },
  {
    scene: "手机使用",
    heading: "手机使用",
    action_tip: "收手机前先站到旁边看十秒他在玩什么，再温和报时。",
    reply_guides: [
      { trigger: "若孩子呛“你自己天天也刷手机”", reply: "接：“你说得对，我有时也刷得停不下来；今晚九点半我的手机也搁茶几充电，你监督我。”" },
    ],
  },
  {
    scene: "亲子沟通",
    heading: "亲子沟通",
    action_tip: "先听完不急着给方案，留住愿意接着聊的门缝。",
    reply_guides: [
      { trigger: "若孩子呛“说了你也不懂”", reply: "接：“确实，你们班里好多事我以前没经历过；我今天不乱出主意，就当个听众行不？”" },
    ],
  },
  {
    scene: "出门准备",
    heading: "出门准备",
    action_tip: "用具体倒计时和二选一替代连声催促。",
    reply_guides: [
      { trigger: "若孩子起床气甩脸不吭声", reply: "接：“早起还没清醒太正常了，温水放桌上了，咱们安静吃早饭不唠叨。”" },
    ],
  },
  {
    scene: "妈妈耗竭",
    heading: "养育耗竭",
    action_tip: "电量见底时如实说出自己的累，把疲惫和孩子分开。",
    reply_guides: [
      { trigger: "若深夜自责反刍停不下来", reply: "手贴胸口默念：“今天太累了才没稳住，这不是坏家长，明早说句软话就行。”" },
    ],
  },
];

const FALLBACK_PHRASE_SWAPS = [
  {
    id: "fb-swap-1",
    scene: "作业拖延",
    raw_phrase: "磨磨蹭蹭干什么呢？天天都要我催！",
    child_reaction: "我又做不好了，干脆更不想动笔。",
    better_phrase: "我看你现在有点累，我们先一起把前两题写完，再休息五分钟好吗？",
  },
  {
    id: "fb-swap-2",
    scene: "手机使用",
    raw_phrase: "整天就知道玩手机，把眼睛玩瞎算了！",
    child_reaction: "大人根本不懂我的放松方式，我要藏起来玩。",
    better_phrase: "我知道这局正到紧要处，我们约定再过五分钟收起来，到点我提醒你。",
  },
  {
    id: "fb-swap-3",
    scene: "出门准备",
    raw_phrase: "都几点了还在磨蹭，迟到了别哭！",
    child_reaction: "一慌脑子更乱，鞋带都系不好了。",
    better_phrase: "离出门还有五分钟，先穿鞋还是先背书包，你选一个先来。",
  },
  {
    id: "fb-swap-4",
    scene: "亲子沟通",
    raw_phrase: "你这是跟谁说话呢？翅膀硬了是不是！",
    child_reaction: "说了也没人听我，不如直接把门关上。",
    better_phrase: "听出来你现在也很委屈，我先不催，等你气顺一点我们再聊。",
  },
  {
    id: "fb-swap-5",
    scene: "睡前冲突",
    raw_phrase: "天天晚上拖到这时候，明早起不来别喊我！",
    child_reaction: "一上床就要被说教，更不想关灯。",
    better_phrase: "时间确实不早了，剩下的明天再弄，今晚先躺下聊两句再关灯。",
  },
  {
    id: "fb-swap-6",
    scene: "妈妈耗竭",
    raw_phrase: "什么都要我操心，我今天实在撑不住了！",
    child_reaction: "是不是因为我太麻烦，大人才这么累？",
    better_phrase: "我今天确实累过头了，先去屋里歇十分钟，待会儿精力缓过来再陪你。",
  },
];

function stripOuterQuotes(raw) {
  return String(raw || "").trim().replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
}

function buildPhraseDeck({ allSwaps = [], customSwaps = [], scene = "全部", savedOnly = false, tonightPhrases = [] } = {}) {
  const curated = Array.isArray(allSwaps) && allSwaps.length ? allSwaps : FALLBACK_PHRASE_SWAPS;
  const custom = (Array.isArray(customSwaps) ? customSwaps : []).map((item) => ({ ...item, isCustom: true }));
  const combined = [...custom, ...curated].map((item, idx) => ({
    ...item,
    id: String(item.id || `swap-${idx}`),
    scene: String(item.scene || "亲子沟通").trim(),
    raw_phrase: stripOuterQuotes(item.raw_phrase),
    better_phrase: stripOuterQuotes(item.better_phrase),
    child_reaction: String(item.child_reaction || "").trim(),
  })).filter((item) => item.raw_phrase && item.better_phrase);

  const savedSet = new Set((Array.isArray(tonightPhrases) ? tonightPhrases : []).map(stripOuterQuotes).filter(Boolean));
  let filtered = combined;
  if (scene === "我写的") {
    filtered = combined.filter((item) => item.isCustom);
  } else if (scene && scene !== "全部") {
    filtered = combined.filter((item) => item.scene === scene);
  }
  if (savedOnly) {
    filtered = filtered.filter((item) => savedSet.has(item.better_phrase));
  }
  return filtered;
}

function collectSceneReplyGuides(scenesList = [], activeScene = "全部") {
  const source = Array.isArray(scenesList) && scenesList.length ? scenesList : FALLBACK_PHRASE_SCENES;
  const all = [];
  source.forEach((meta) => {
    if (!meta || typeof meta !== "object") return;
    const sceneName = String(meta.scene || "").trim();
    (Array.isArray(meta.reply_guides) ? meta.reply_guides : []).forEach((g, idx) => {
      if (!g || !g.trigger || !g.reply) return;
      all.push({
        id: `${sceneName}-${idx}`,
        scene: sceneName,
        trigger: String(g.trigger).trim(),
        reply: String(g.reply).trim(),
      });
    });
  });
  if (!activeScene || activeScene === "全部" || activeScene === "我写的") return all;
  return all.filter((item) => item.scene === activeScene);
}

function extractDiarySnippetsForPhrases(diaries, limit = 5) {
  const list = Array.isArray(diaries)
    ? diaries
    : (diaries && Array.isArray(diaries.items) ? diaries.items : []);
  const seen = new Set();
  const out = [];
  list.forEach((item, idx) => {
    if (!item || typeof item !== "object" || out.length >= limit) return;
    const raw = String(
      item.automatic_thought || item.event_description || item.raw_text || item.parent_action || ""
    ).replace(/\s+/g, " ").trim();
    if (!raw || raw.length < 4) return;
    const fullText = raw.slice(0, 80);
    if (seen.has(fullText)) return;
    seen.add(fullText);
    const scene = String(item.scene || "亲子沟通").trim() || "亲子沟通";
    const shortLabel = fullText.length > 16 ? `${fullText.slice(0, 16)}…` : fullText;
    out.push({
      id: String(item.id || `diary-snip-${idx}`),
      scene,
      shortLabel,
      fullText,
    });
  });
  return out;
}

function buildPhraseFollowupItems(tonightPhrases = [], customSwaps = [], effectivePhrases = []) {
  const effSet = new Set(
    (Array.isArray(effectivePhrases) ? effectivePhrases : [])
      .map((item) => stripOuterQuotes(typeof item === "string" ? item : item && item.text))
      .filter(Boolean)
  );
  const seen = new Set();
  const items = [];

  (Array.isArray(customSwaps) ? customSwaps : []).forEach((swap, idx) => {
    if (!swap) return;
    const better = stripOuterQuotes(swap.better_phrase);
    if (!better || seen.has(better)) return;
    seen.add(better);
    items.push({
      id: String(swap.id || `fu-custom-${idx}`),
      scene: String(swap.scene || "亲子沟通"),
      rawPhrase: stripOuterQuotes(swap.raw_phrase),
      betterPhrase: better,
      sourceLabel: "自建翻卡",
      isEffective: effSet.has(better),
    });
  });

  (Array.isArray(tonightPhrases) ? tonightPhrases : []).forEach((phrase, idx) => {
    const clean = stripOuterQuotes(phrase);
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

module.exports = {
  TIER_OPTIONS,
  WORKSHOP_CATALOG,
  BRIDGE_WORKSHOPS,
  normalizeTierKey,
  resolveHubWorkshopRoute,
  getWorkshopMeta,
  bumpWorkshopMastery,
  formatMasterySummary,
  PIE_BASELINE_TEMPLATES,
  PIE_MICRO_BUDGET_DAYS,
  PIE_PAPER_TIME_SLOTS,
  describePieTierObservation,
  extractNonParentingCandidates,
  getMicroBudgetSuggestionsForRole,
  buildPieMicroBudgetAnchor,
  parsePieSummaryToWeights,
  buildPieSnapshotComparison,
  REFEREE_PRESET_OPTIONS,
  REFEREE_KIND_REPLY_OPTIONS,
  CFT_WORRY_PRESETS,
  CFT_THANK_PRESETS,
  CFT_DECISION_PRESETS,
  buildCftProtectiveResponse,
  summarizeRecurringCriticThemes,
  W13_SAFE_EXPERIMENTS,
  EXPERIMENT_E140_PRINCIPLE,
  getExperimentLadderByStage,
  summarizeExperimentExpectancyGap,
  COMMON_HUMANITY_CHIPS,
  FRIEND_COMFORT_PRESETS,
  flipFriendSentenceToSelf,
  BRAKE_SIGNAL_OPTIONS,
  BRAKE_ACTION_OPTIONS,
  BRAKE_PLAN_B_OPTIONS,
  UP_BODY_HOTSPOTS,
  findBodyHotspotBySignal,
  buildBodyBrakeAnchor,
  buildPersonalSoothingLibrary,
  FALLBACK_PHRASE_SCENES,
  FALLBACK_PHRASE_SWAPS,
  stripOuterQuotes,
  buildPhraseDeck,
  collectSceneReplyGuides,
  extractDiarySnippetsForPhrases,
  buildPhraseFollowupItems,
};
