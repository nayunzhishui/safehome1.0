// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 《松动完美》四套工坊纯函数领域引擎：8 张 pp_* 微卡直挂、双维度微瑕实验兼容、饼图差值、裁判防覆盖与提交规整。

const {
  SELF_CHECK_TILES, canShowPendingClinicalContent, getChildStageProfile,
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
};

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
  if (!canShowPendingClinicalContent(envVersion).allowed) return [];
  const raw = String(workshop || "referee").trim().toLowerCase();
  const ids = WORKSHOP_CARD_IDS[raw === "cooling" ? "up" : raw] || WORKSHOP_CARD_IDS.referee;
  return ids.map(hydratePpCard).filter(Boolean);
}

function getGridRelatedCards(selectedTileIds, envVersion, limit = 3) {
  if (!canShowPendingClinicalContent(envVersion).allowed || !Array.isArray(selectedTileIds) || !selectedTileIds.length) return [];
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
  PP_CARD_CATALOG, WORKSHOP_CARD_IDS, REFEREE_DIAL_TICKS, REFEREE_DIAL_PRESETS, refereeVolumeToDeg,
  getWorkshopRelatedCards, getGridRelatedCards, normalizeExperimentEntry, formatExperimentEvidenceRow,
  computePieDeltaRows, buildRefereeReply, resolveRefereeReplyAfterVolumeChange, formatRecentRefereeRewrites,
  flipFriendToSelf, buildWorkshopSubmissionSpec,
};
