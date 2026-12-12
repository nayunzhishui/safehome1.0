// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 《松动完美》四套工坊纯函数领域引擎：8 张 pp_* 微卡直挂、双维度微瑕实验兼容、饼图差值、裁判防覆盖与提交规整。

const {
  SELF_CHECK_TILES, getPerfectionismTopicReleaseState, getChildStageProfile,
  MICRO_EXPERIMENT_OPTIONS, SAFE_EXPERIMENT_OPTIONS, CUSTOM_SAFE_EXPERIMENT_ID, normalizePieSlices,
} = require("./perfectionismFlow");

const PP_CARD_ROWS = [
  ["pp_grid_checkin", "用九宫格只圈出今天最紧绷的一两格", 4, "只圈 1 到 2 个具体紧绷画面，把笼统挫败缩成看得清的小线索"],
  ["pp_value_basket", "别把全部自我价值都押在育儿一个篮子里", 6, "理清生活多元角色，留出一件 15 分钟纯粹舒心的非育儿小事"],
  ["pp_inner_referee", "给耳边的「育儿裁判」拧低音量", 5, "把苛责声音外化命名，用一句降噪话把音量调回 3 格"],
  ["pp_six_part_slice", "降温后把一次失控切成六小格复盘", 6, "确认情绪降到 8 分以下后，把瞬间切开看清下次最小缺口"],
  ["pp_error_three_layers", "把育儿小失误拆成三层拿掉自责定罪", 5, "拆开客观事件、实际后果与自我附加评价，拿掉人格审判"],
  ["pp_safe_micro_experiment", "挑一件绝对安全的小事做微瑕实验", 8, "守住安全与照护红线，记录预计与真实结果做现实核对"],
  ["pp_rule_to_guide", "把「必须做到满分」改成灵活指南", 5, "留住好初衷，把死规条改写成带情境余地的灵活指南"],
  ["pp_conflict_repair_3step", "发火降温后三句话温和修复不求孩子哄", 4, "降温后认下语气太冲、看见孩子感受并约定下次暂停"],
];

const PP_CARD_CATALOG = {};
PP_CARD_ROWS.forEach(([id, title, durationMinutes, shortHint]) => {
  PP_CARD_CATALOG[id] = { id, title, durationMinutes, shortHint };
});

const WORKSHOP_CARD_IDS = {
  referee: ["pp_inner_referee", "pp_error_three_layers"],
  pie: ["pp_value_basket", "pp_grid_checkin"],
  experiment: ["pp_safe_micro_experiment", "pp_rule_to_guide"],
  up: ["pp_conflict_repair_3step", "pp_six_part_slice"],
  rule: ["pp_rule_to_guide", "pp_error_three_layers"],
  bedtime: ["pp_inner_referee", "pp_conflict_repair_3step"],
};

const BEDTIME_WORRY_PRESETS = ["晚上催作业拔高了声音", "没按计划陪读完", "陪娃时分心看手机", "对家人语气有点冲", "明天的安排还没理完"];
const BEDTIME_STEADY_PRESETS = ["按时把晚饭端上桌", "发火前忍住停了三秒", "很累还是陪他洗漱完", "今天准时接送和沟通完", "睡前把明天物品放好了"];

const RIGID_WORD_PATTERNS = ["必须", "应该", "绝不能", "绝对不能", "每天都要", "每次都", "满分", "否则就", "一点错都不能", "不能发火"];
const RULE_WORKSHOP_PRESETS = {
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
const ERROR_LOAD_OPTIONS = ["连轴加班", "昨晚缺觉", "同时顾多件事", "临时突发状况", "身体不舒服"];
const RULE_SOFTEN_PAIRS = [
  [/[，,；;]?\s*否则就[^。！？!?.]*/g, ""], [/一点错都不能[留出犯有]?/g, "允许偶有小疏漏"],
  [/绝对不能|绝不能/g, "尽量避免"], [/不能发火/g, "尽量少动气"],
  [/每天都要/g, "平时精力够时尽量"], [/每次都要?/g, "平时尽量"],
  [/拿到满分状态|做到满分/g, "稳步推进"], [/满分/g, "稳妥用心"],
  [/一定要|必须/g, "尽量"], [/应该/g, "希望尽量"], [/尽量尽量/g, "尽量"],
];

function normalizeWorkshopKey(w) {
  const r = String(w || "referee").trim().toLowerCase();
  if (r === "cooling") return "up";
  if (r === "rule_to_guide" || r === "error_layers") return "rule";
  if (r === "sleep_close" || r === "close_today") return "bedtime";
  return r;
}

function buildBedtimeClosureSlip({ worryText = "", steadyThing = "", drawerPut = false } = {}) {
  const worry = String(worryText || "").trim();
  const steady = String(steadyThing || "").trim();
  const put = Boolean(drawerPut);
  const closingLine = put
    ? "今晚不审案，这件事先放进明早抽屉。今天做到这里就够了，不完美的一天也可以安心睡。"
    : "今天不必拿一次小插曲一票否决整天，做到这里就够了，不完美的一天也可以安心睡。";
  const parts = [worry && `${put ? "已放进明早抽屉" : "今晚打转的小事"}：${worry}`, steady && `今天做稳的小事：${steady}`].filter(Boolean);
  return {
    worryText: worry, steadyThing: steady, drawerPut: put,
    drawerStatus: put ? "已暂存明早抽屉，今晚不审案" : "点一下放进明早抽屉，今晚不审案",
    closingLine, plainSummary: parts.length ? `${parts.join("；")}。` : closingLine,
  };
}

function formatRecentBedtimeClosures(list, limit = 3) {
  return (Array.isArray(list) ? list : [])
    .filter((i) => i && typeof i === "object" && (String(i.worry_text || i.worryText || "").trim() || String(i.steady_thing || i.steadyThing || "").trim()))
    .slice(0, limit)
    .map((i, idx) => ({
      id: String(i.id || `bed-${idx}`),
      savedAt: String(i.savedAt || i.saved_at || "近期"),
      worryText: String(i.worry_text || i.worryText || "").trim(),
      steadyThing: String(i.steady_thing || i.steadyThing || "").trim(),
      drawerPut: Boolean(i.drawer_put !== undefined ? i.drawer_put : i.drawerPut),
      closingLine: String(i.closing_line || i.closingLine || "").trim(),
    }));
}

function detectRigidWords(text) {
  const s = String(text || "");
  return s ? RIGID_WORD_PATTERNS.filter((w) => s.includes(w)) : [];
}

function getRuleWorkshopPresets(stageId) {
  const k = String(stageId || "all").trim().toLowerCase();
  const id = RULE_WORKSHOP_PRESETS[k] ? k : "all";
  return { stageId: id, rigidRules: RULE_WORKSHOP_PRESETS[id].rigidRules.slice(), exceptionClauses: RULE_WORKSHOP_PRESETS[id].exceptionClauses.slice() };
}

function buildFlexibleGuidePreview({ rigidRule = "", exceptionClause = "" } = {}) {
  const r = String(rigidRule || "").trim();
  const e = String(exceptionClause || "").trim().replace(/[。！？!?]+$/, "");
  if (!r) return e ? `平时精力够时尽量照顾好这份用心；${e}。` : "";
  const core = RULE_SOFTEN_PAIRS.reduce((acc, [re, rep]) => acc.replace(re, rep), r).replace(/[，,；;。！？!?]+$/g, "").trim() || r.replace(/[。！？!?]+$/, "");
  return `${core}；${e || "精力见底或突发忙乱时，允许先照顾好自己再留余地"}。`;
}

function buildErrorThreeLayersSummary({ fact = "", loads = [], selfConviction = "", stripped = false, nextStep = "" } = {}) {
  const f = String(fact || "").trim();
  const ls = Array.isArray(loads) ? loads.map((v) => String(v || "").trim()).filter(Boolean) : [];
  const sc = String(selfConviction || "").trim();
  const st = Boolean(stripped);
  const ns = String(nextStep || "").trim();
  const parts = [
    f && `客观小事：${f}`,
    ls.length && `当时负荷：${ls.join("、")}`,
    sc && (st ? `已划掉多余定罪（原念头：${sc}）` : `附加定罪：${sc}`),
    ns && `轻补救一步：${ns}`,
  ].filter(Boolean);
  return {
    fact: f, loads: ls, loadsText: ls.join(" / "), selfConviction: sc, stripped: st, nextStep: ns,
    plainSummary: parts.length ? `${parts.join("；")}。` : "",
    reframedSentence: f ? `这件事只是「${f}」${ls.length ? `，当时正顶着${ls.join("、")}` : ""}；只说明此刻忙乱，不代表我没用心${ns ? `，下一步先${ns}` : ""}。` : "",
  };
}

function formatRecentRuleRewrites(list, limit = 3) {
  return (Array.isArray(list) ? list : [])
    .filter((i) => i && typeof i === "object" && String(i.rigid_rule || i.flexible_guide || i.fact || i.summary || "").trim())
    .slice(0, limit)
    .map((i, idx) => {
      const err = i.kind === "error";
      const ls = Array.isArray(i.loads) && i.loads.length ? `（${i.loads.join(" / ")}）` : "";
      return {
        id: String(i.id || `rule-${idx}`), kind: err ? "error" : "guide", kindLabel: err ? "失误三层拆解" : "必须 -> 指南",
        savedAt: String(i.savedAt || i.saved_at || "近期"),
        beforeLabel: err ? "客观小事" : "旧规条", beforeText: err ? `${String(i.fact || "").trim()}${ls}` : String(i.rigid_rule || "").trim(),
        afterLabel: err ? (i.next_step ? "轻补救" : "平实视角") : "灵活指南", afterText: err ? String(i.next_step || i.summary || "").trim() : String(i.flexible_guide || "").trim(),
      };
    });
}

const REFEREE_DIAL_TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => ({ value: v, deg: -120 + v * 24, major: v % 5 === 0 }));
const REFEREE_DIAL_PRESETS = [0, 3, 5, 8, 10];

function clampTen(value, fallback = 0) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : fallback;
}

function refereeVolumeToDeg(vol) {
  return -120 + clampTen(vol, 0) * 24;
}

function hydratePpCard(cardId) {
  const m = PP_CARD_CATALOG[cardId];
  return m ? { ...m, durationText: `约 ${m.durationMinutes} 分钟`, url: `/pages/task-detail/index?card_id=${encodeURIComponent(m.id)}&card_title=${encodeURIComponent(m.title)}` } : null;
}

function getWorkshopRelatedCards(workshop, envVersion) {
  if (!getPerfectionismTopicReleaseState(envVersion).allowed) return [];
  const key = normalizeWorkshopKey(workshop);
  const ids = WORKSHOP_CARD_IDS[key] || WORKSHOP_CARD_IDS.referee;
  return ids.map(hydratePpCard).filter(Boolean);
}

function getGridRelatedCards(selectedTileIds, envVersion, limit = 3) {
  if (!getPerfectionismTopicReleaseState(envVersion).allowed || !Array.isArray(selectedTileIds) || !selectedTileIds.length) return [];
  const byId = {};
  SELF_CHECK_TILES.forEach((t) => { byId[t.id] = t; });
  const seen = new Set();
  const out = [];
  selectedTileIds.forEach((tid) => {
    const tile = byId[tid];
    const mapped = tile ? (Array.isArray(tile.mappedCardIds) ? tile.mappedCardIds : (tile.cardId ? [tile.cardId] : [])) : [];
    mapped.forEach((cid) => {
      if (out.length >= limit || seen.has(cid)) return;
      const card = hydratePpCard(cid);
      if (card) { seen.add(cid); out.push(card); }
    });
  });
  return out;
}

function normalizeExperimentEntry(raw = {}) {
  const s = raw && typeof raw === "object" ? raw : {};
  const expectedSeverity = clampTen(s.expectedSeverity !== undefined && s.expectedSeverity !== "" ? s.expectedSeverity : s.worryScore, 7);
  const expectedDistress = clampTen(s.expectedDistress, expectedSeverity);
  const afterRecorded = Boolean(s.afterRecorded !== undefined ? s.afterRecorded : s.afterWorrySet);
  const actualSeverity = afterRecorded ? clampTen(s.actualSeverity !== undefined && s.actualSeverity !== "" ? s.actualSeverity : s.afterWorryScore, 0) : 0;
  const actualDistress = afterRecorded ? clampTen(s.actualDistress, actualSeverity) : 0;
  return {
    ...s,
    kind: "experiment",
    id: String(s.id || ""),
    dateLabel: String(s.dateLabel || ""),
    title: String(s.title || "微瑕小实验"),
    worryText: String(s.worryText || ""),
    actualText: String(s.actualText || ""),
    expectedSeverity, expectedDistress, actualSeverity, actualDistress, afterRecorded,
    worryScore: expectedSeverity, afterWorrySet: afterRecorded, afterWorryScore: actualSeverity,
  };
}

function formatExperimentEvidenceRow(entry = {}) {
  const n = normalizeExperimentEntry(entry);
  return {
    ...n,
    scoreSummary: n.afterRecorded
      ? `后果 ${n.expectedSeverity} -> ${n.actualSeverity} / 难受 ${n.expectedDistress} -> ${n.actualDistress}`
      : `后果 ${n.expectedSeverity} / 难受 ${n.expectedDistress} / 待补记`,
    statusLabel: n.afterRecorded ? "已补记" : "待补记",
    worryLine: n.worryText || "尚未写下最担心的画面",
    actualLine: n.actualText || "试做完回来补一句实际发生了什么",
    editUrl: `/pages/training-card/index?mode=perfectionism&workshop=experiment&editLogId=${encodeURIComponent(n.id)}`,
  };
}

function computePieDeltaRows(nowSlices, easeSlices, easeEdited) {
  if (!easeEdited) return [];
  const nowMap = {};
  const easeMap = {};
  const colorMap = {};
  const labels = [];
  const add = (list, target) => normalizePieSlices(list).forEach((item) => {
    const label = String(item.label || "").trim();
    if (!label) return;
    target[label] = (target[label] || 0) + Number(item.pct || 0);
    if (!colorMap[label] && item.color) colorMap[label] = item.color;
    if (!labels.includes(label)) labels.push(label);
  });
  add(easeSlices, easeMap);
  add(nowSlices, nowMap);
  const rows = labels.map((label) => {
    const nowPct = nowMap[label] || 0;
    const easePct = easeMap[label] || 0;
    const delta = easePct - nowPct;
    return {
      label, nowPct, easePct, delta,
      deltaText: delta > 0 ? `+${delta}%` : delta < 0 ? `${delta}%` : "持平",
      direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
      color: colorMap[label] || "",
    };
  });
  return rows.some((r) => r.delta !== 0) ? rows : [];
}

function buildRefereeReply(volume) {
  const v = clampTen(volume, 5);
  if (v <= 2) return "这个声音还在背景里，但此刻它不用替我做决定。我今晚确实累了，先缓一口气。";
  if (v <= 5) return "我知道你怕我把孩子带歪。但我今晚确实累了，先降半度，等会儿再温和地补一句。";
  return "这会儿脑子里的苛责声有点大，先不急着跟它争辩，把它当成提醒我“太绷紧了”的信号。";
}

function resolveRefereeReplyAfterVolumeChange({ volume, currentReply, userEdited }) {
  return userEdited && String(currentReply || "").trim() ? String(currentReply) : buildRefereeReply(volume);
}

function formatRecentRefereeRewrites(list, limit = 3) {
  return (Array.isArray(list) ? list : [])
    .filter((i) => i && typeof i === "object" && (String(i.quote || "").trim() || String(i.reply || "").trim()))
    .slice(0, limit)
    .map((i, idx) => {
      const volume = clampTen(i.volume, 4);
      return { id: String(i.id || `ref-${idx}`), quote: String(i.quote || "").trim(), reply: String(i.reply || "").trim(), volume, volumePct: volume * 10, savedAt: String(i.savedAt || i.saved_at || "近期") };
    });
}

function flipFriendToSelf(text) {
  const clean = String(text || "").trim();
  return clean ? clean.replace(/你/g, "我").replace(/她/g, "我自己") : "我今天已经撑了很久了，刚才绷紧一下不代表我不够用心，先给自己缓一口气。";
}

function syncScore(primary, legacy, fb) {
  return legacy !== undefined && primary !== undefined && legacy !== primary ? clampTen(legacy, fb) : clampTen(primary !== undefined ? primary : legacy, fb);
}

function syncBool(primary, legacy) {
  return legacy !== undefined && primary !== undefined && Boolean(legacy) !== Boolean(primary) ? Boolean(legacy) : Boolean(primary !== undefined ? primary : legacy);
}

function buildWorkshopSubmissionSpec(state = {}) {
  const mode = state.activeWorkshop || "referee";
  const stageProfile = state.activeStageProfile || getChildStageProfile(state.activeChildStage);
  const stageScene = `养育完美主义（${stageProfile.label}）`;

  if (mode === "referee") {
    const chosen = (state.experimentOptions || []).find((i) => i.id === state.selectedExperimentId) || (stageProfile.microExperiments && stageProfile.microExperiments[0]) || MICRO_EXPERIMENT_OPTIONS[0];
    const note = String(state.refereeNote || "").trim();
    const thought = String(state.refereeThought || "");
    const vol = clampTen(state.refereeVolume, 5);
    const reply = String(state.refereeKindReply || "").trim() || buildRefereeReply(vol);
    return {
      workshop: "referee", text: note || thought, hasUserFreeText: Boolean(note), scene: stageScene, intensity: vol, thought, behavior: chosen.label,
      effects: {
        latestThought: thought,
        refereeRewrite: { quote: thought, volume: vol, reply, note: state.refereeNote || "" },
        practiceLog: { kind: "referee", title: chosen.label, body: `${chosen.worry} 音量从 ${state.refereeInitialVolume ?? 10} 调到 ${vol}。`, thought, volumeFrom: state.refereeInitialVolume ?? 10, volumeTo: vol },
      },
    };
  }

  if (mode === "pie") {
    const summary = (state.activeSlices || []).map((s) => `${s.label} ${s.pct}%`).join("、");
    const note = String(state.pieNote || "").trim();
    const modeLabel = state.pieMode === "ease" ? "想松动一点" : "现在的分配";
    return {
      workshop: "pie", text: note || summary, hasUserFreeText: Boolean(note), scene: stageScene, intensity: 5, thought: summary, behavior: modeLabel,
      effects: {
        pieSnapshot: { modeLabel, summary, note: state.pieNote || "" },
        practiceLog: { kind: "pie", title: `自我价值饼图（${modeLabel}）`, body: note || summary },
      },
    };
  }

  if (mode === "experiment") {
    const expPool = Array.isArray(state.safeExperimentOptions) && state.safeExperimentOptions.length ? state.safeExperimentOptions : SAFE_EXPERIMENT_OPTIONS;
    const isCustom = state.selectedSafeExpId === CUSTOM_SAFE_EXPERIMENT_ID;
    const chosen = isCustom ? { id: CUSTOM_SAFE_EXPERIMENT_ID, label: String(state.customSafeExpLabel || "").trim() } : (expPool.find((i) => i.id === state.selectedSafeExpId) || expPool[0]);
    if (!chosen || !chosen.label) return null;
    const expectedSeverity = syncScore(state.expectedSeverity, state.worryScore, 7);
    const expectedDistress = clampTen(state.expectedDistress, expectedSeverity);
    const afterRecorded = syncBool(state.afterRecorded, state.afterWorrySet);
    const actualSeverity = afterRecorded ? syncScore(state.actualSeverity, state.afterWorryScore, 0) : 0;
    const actualDistress = afterRecorded ? clampTen(state.actualDistress, actualSeverity) : 0;
    const entry = {
      kind: "experiment", experimentId: chosen.id, childStage: state.activeChildStage || "all", title: chosen.label, isCustomExperiment: isCustom,
      expectedSeverity, expectedDistress, actualSeverity, actualDistress, afterRecorded,
      worryScore: expectedSeverity, afterWorrySet: afterRecorded, afterWorryScore: actualSeverity,
      worryText: state.worryText || "", actualText: state.actualText || "",
    };
    const text = [isCustom ? chosen.label : "", entry.worryText, entry.actualText].map((v) => String(v || "").trim()).filter(Boolean).join(" ");
    return {
      workshop: "experiment", text: text || chosen.label, hasUserFreeText: Boolean(text), scene: stageScene, intensity: afterRecorded ? actualSeverity : expectedSeverity,
      thought: entry.worryText, behavior: entry.actualText || chosen.label,
      effects: { editingExperimentLogId: state.editingExperimentLogId || "", experimentEntry: entry },
    };
  }

  if (mode === "rule") {
    if (state.ruleSubMode === "error") {
      const s = buildErrorThreeLayersSummary({ fact: state.errorFactText, loads: state.errorSelectedLoads, selfConviction: state.errorConvictionText, stripped: state.errorConvictionStripped, nextStep: state.errorNextStepText });
      if (!s.fact) return null;
      return {
        workshop: "rule", text: [s.fact, s.loads.join("、"), s.selfConviction, s.nextStep].filter(Boolean).join("；"),
        hasUserFreeText: Boolean(s.fact || s.selfConviction || s.nextStep), scene: stageScene, intensity: 5,
        thought: s.selfConviction || s.fact, behavior: s.nextStep || (s.stripped ? "划掉多余定罪" : "拆解失误三层"),
        effects: {
          ruleRewrite: { kind: "error", stage: state.activeChildStage || "all", fact: s.fact, loads: s.loads, self_conviction: s.selfConviction, stripped: s.stripped, next_step: s.nextStep, summary: s.reframedSentence },
          practiceLog: { kind: "rule", subMode: "error", title: "失误三层拆解", body: s.plainSummary, thought: s.selfConviction || s.fact },
        },
      };
    }
    const rigidRule = String(state.ruleRigidText || "").trim();
    if (!rigidRule) return null;
    const exceptionClause = String(state.ruleExceptionText || "").trim();
    const flexibleGuide = String(state.rulePreviewText || "").trim() || buildFlexibleGuidePreview({ rigidRule, exceptionClause });
    return {
      workshop: "rule", text: [rigidRule, exceptionClause, flexibleGuide].filter(Boolean).join("；"),
      hasUserFreeText: Boolean(state.userEditedRuleText || state.userEditedRuleException), scene: stageScene, intensity: 5,
      thought: rigidRule, behavior: flexibleGuide,
      effects: {
        ruleRewrite: { kind: "guide", stage: state.activeChildStage || "all", rigid_rule: rigidRule, rigid_words: detectRigidWords(rigidRule), exception_clause: exceptionClause, flexible_guide: flexibleGuide },
        practiceLog: { kind: "rule", subMode: "guide", title: "必须改为灵活指南", body: `旧规条：${rigidRule} / 灵活指南：${flexibleGuide}`, thought: rigidRule },
      },
    };
  }

  if (mode === "bedtime") {
    const slip = buildBedtimeClosureSlip({ worryText: state.bedtimeWorryText, steadyThing: state.bedtimeSteadyText, drawerPut: state.bedtimeDrawerPut });
    if (!slip.worryText && !slip.steadyThing) return null;
    const text = [slip.worryText, slip.steadyThing].filter(Boolean).join("；");
    return {
      workshop: "bedtime", text,
      hasUserFreeText: Boolean(state.userEditedBedtimeWorry || state.userEditedBedtimeSteady),
      scene: stageScene, intensity: 4,
      thought: slip.worryText, behavior: slip.steadyThing || (slip.drawerPut ? "已暂存明早抽屉" : "睡前合上今天"),
      effects: {
        bedtimeClosure: { stage: state.activeChildStage || "all", worry_text: slip.worryText, steady_thing: slip.steadyThing, drawer_put: slip.drawerPut, closing_line: slip.closingLine },
        practiceLog: { kind: "bedtime", title: "睡前合上今天", body: slip.plainSummary, thought: slip.worryText },
      },
    };
  }

  const partsList = Array.isArray(state.selectedBodyParts) ? state.selectedBodyParts : [];
  const parts = partsList.join("、");
  const upTemp = clampTen(state.upTemp, 6);
  if (state.groundingActive) {
    const summary = `情绪到 ${upTemp}/10${parts ? `（${parts}）` : ""}，先完成 1 分钟着陆降温。`;
    return {
      workshop: "up", text: summary, hasUserFreeText: false, scene: stageScene, intensity: upTemp, thought: summary, behavior: "先着陆降温 1 分钟",
      effects: {
        coolDownNote: { temp: upTemp, body_parts: partsList, friend_text: "", self_notice: summary, self_common: "", self_kind: "先照顾身体稳下来，再慢慢处理后面的事。", note: "1 分钟着陆降温" },
        practiceLog: { kind: "cooldown", title: "先着陆降温 1 分钟", body: summary },
      },
    };
  }
  const text = [state.selfNoticeText, state.selfKindText, state.friendComfortText].map((s) => String(s || "").trim()).filter(Boolean).join(" ");
  const kindText = state.selfKindText || state.friendComfortText || "";
  return {
    workshop: "up", text, hasUserFreeText: Boolean(String(state.selfNoticeText || "").trim() || String(state.selfKindText || "").trim()),
    scene: "养育完美主义", intensity: upTemp, thought: state.selfNoticeText || "", behavior: kindText,
    effects: {
      coolDownNote: { temp: upTemp, body_parts: partsList, friend_text: state.friendComfortText || "", self_notice: state.selfNoticeText || "", self_common: state.selfCommonText || "", self_kind: kindText },
      practiceLog: { kind: "cooldown", title: "先降温，再对自己说", body: `温度 ${upTemp}/10${parts ? `（${parts}）` : ""}。对自己说：${kindText}` },
    },
  };
}

module.exports = {
  PP_CARD_CATALOG, WORKSHOP_CARD_IDS, RIGID_WORD_PATTERNS, ERROR_LOAD_OPTIONS,
  BEDTIME_WORRY_PRESETS, BEDTIME_STEADY_PRESETS, buildBedtimeClosureSlip, formatRecentBedtimeClosures,
  REFEREE_DIAL_TICKS, REFEREE_DIAL_PRESETS, refereeVolumeToDeg, normalizeWorkshopKey,
  detectRigidWords, getRuleWorkshopPresets, buildFlexibleGuidePreview, buildErrorThreeLayersSummary, formatRecentRuleRewrites,
  getWorkshopRelatedCards, getGridRelatedCards, normalizeExperimentEntry, formatExperimentEvidenceRow,
  computePieDeltaRows, buildRefereeReply, resolveRefereeReplyAfterVolumeChange, formatRecentRefereeRewrites,
  flipFriendToSelf, buildWorkshopSubmissionSpec,
};
