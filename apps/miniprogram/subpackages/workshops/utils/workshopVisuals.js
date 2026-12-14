// Author: Antigravity | Date: 2026-12-12 | Tool created by Antigravity
// 独立工坊分包可视化辅助：复用饼图 Canvas 2D 重绘与相册存图，封装跨期双条对比与预期落差条宽计算。

const pf = require("../../../utils/perfectionismFlow");
const pieCanvas = require("../../../utils/perfectionismPieCanvas");

function buildPieComparisonBarData(comparison) {
  if (!comparison || !comparison.available || !comparison.baseline || !comparison.latest) {
    return { available: false, baselineSegments: [], latestSegments: [] };
  }
  const colorByLabel = {};
  let colorCursor = 0;
  const assignColor = (label) => {
    if (!colorByLabel[label]) {
      colorByLabel[label] = pf.PIE_SLICE_COLORS[colorCursor % pf.PIE_SLICE_COLORS.length];
      colorCursor += 1;
    }
    return colorByLabel[label];
  };
  const mapSegments = (slices) => (Array.isArray(slices) ? slices : []).map((s, idx) => ({
    id: `${s.label}-${idx}`,
    label: s.label,
    pct: Math.max(0, Math.min(100, Math.round(Number(s.pct) || 0))),
    color: assignColor(s.label),
  }));

  return {
    available: true,
    baselineLabel: comparison.baseline.dateLabel,
    latestLabel: comparison.latest.dateLabel,
    baselineSegments: mapSegments(comparison.baseline.slices),
    latestSegments: mapSegments(comparison.latest.slices),
  };
}

function scoreToBarPct(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return 0;
  return Math.max(4, Math.min(100, Math.round(n * 10)));
}

function buildExperimentGapBarData({
  expectedSeverity = 7,
  actualSeverity = 0,
  expectedDistress = 7,
  actualDistress = 0,
  afterRecorded = false,
} = {}) {
  const expSev = Math.max(0, Math.min(10, Math.round(Number(expectedSeverity) || 0)));
  const expDis = Math.max(0, Math.min(10, Math.round(Number(expectedDistress) || 0)));
  const recorded = Boolean(afterRecorded);
  const actSev = recorded ? Math.max(0, Math.min(10, Math.round(Number(actualSeverity) || 0))) : null;
  const actDis = recorded ? Math.max(0, Math.min(10, Math.round(Number(actualDistress) || 0))) : null;

  const sevGap = recorded ? expSev - actSev : null;
  const disGap = recorded ? expDis - actDis : null;

  return {
    recorded,
    expectedSeverityPct: scoreToBarPct(expSev),
    actualSeverityPct: recorded ? scoreToBarPct(actSev) : 0,
    expectedDistressPct: scoreToBarPct(expDis),
    actualDistressPct: recorded ? scoreToBarPct(actDis) : 0,
    severityGapText: !recorded
      ? `事前 ${expSev} 分，试做后补记`
      : sevGap > 0
        ? `比预计轻了 ${sevGap} 分`
        : sevGap === 0
          ? `与预计持平（${actSev} 分）`
          : `比预计重了 ${Math.abs(sevGap)} 分，先照顾好自己`,
    distressGapText: !recorded
      ? `事前 ${expDis} 分，试做后补记`
      : disGap > 0
        ? `比预计轻松 ${disGap} 分`
        : disGap === 0
          ? `与预计持平（${actDis} 分）`
          : `比预计难受 ${Math.abs(disGap)} 分，先缓一缓`,
  };
}

function buildPieLooseningArc(comparison, curtainPct = 50) {
  const safePct = Math.max(0, Math.min(100, Math.round(Number(curtainPct) || 0)));
  if (!comparison || !comparison.available || !comparison.baseline || !comparison.latest) {
    return {
      available: false,
      curtainPct: safePct,
      readout: "",
      arcRows: [],
    };
  }
  const baseLabel = comparison.baseline.dateLabel || "最初快照";
  const latestLabel = comparison.latest.dateLabel || "最近快照";
  const ratio = safePct / 100;
  let readout = `拉帘对照中：向右多扫可展开最近松动态（${safePct}%）`;
  if (safePct <= 15) readout = `正在聚焦：最初紧绷态（${baseLabel}）`;
  else if (safePct >= 85) readout = `正在聚焦：最近松动态（${latestLabel}）`;

  const arcRows = (Array.isArray(comparison.deltas) ? comparison.deltas : []).map((row) => {
    const basePct = Math.max(0, Math.min(100, Math.round(Number(row.basePct) || 0)));
    const latestPct = Math.max(0, Math.min(100, Math.round(Number(row.latestPct) || 0)));
    const blendedPct = Math.round(basePct + (latestPct - basePct) * ratio);
    return {
      label: row.label,
      basePct,
      latestPct,
      blendedPct,
      delta: row.delta,
      deltaText: row.deltaText,
      direction: row.direction,
      spanLeft: Math.min(basePct, latestPct),
      spanWidth: Math.max(2, Math.abs(latestPct - basePct)),
    };
  });

  return {
    available: true,
    curtainPct: safePct,
    baselineLabel: baseLabel,
    latestLabel,
    readout,
    arcRows,
  };
}

const REFEREE_WAVE_PROFILES = {
  0: { tone: "clay", heights: [34, 86, 46, 96, 38, 90, 54, 100, 42, 88, 50, 82, 36] },
  1: { tone: "warm", heights: [30, 62, 48, 72, 42, 68, 52, 70, 44, 64, 48, 58, 32] },
  2: { tone: "soft", heights: [26, 40, 48, 52, 44, 54, 48, 52, 42, 46, 38, 34, 26] },
  3: { tone: "celadon", heights: [20, 26, 34, 42, 46, 48, 50, 48, 46, 42, 34, 26, 20] },
};

function buildRefereeMistWaveState({ clearedLayers = {}, quietSafetyLocked = false } = {}) {
  const c = clearedLayers && typeof clearedLayers === "object" ? clearedLayers : {};
  const worry = Boolean(c.worry);
  const thanks = Boolean(c.thanks);
  const decision = Boolean(c.decision);
  const clearedCount = Number(worry) + Number(thanks) + Number(decision);
  const calmPct = Math.round((clearedCount / 3) * 100);
  const profile = REFEREE_WAVE_PROFILES[clearedCount] || REFEREE_WAVE_PROFILES[0];
  const tone = quietSafetyLocked ? "quiet" : profile.tone;
  const bars = profile.heights.map((h, idx) => ({
    id: `wb-${idx}`,
    heightRpx: quietSafetyLocked ? 18 : h,
    tone,
  }));

  let statusText = "三层墨雾待拨散：声波仍带焦躁尖刺，先听见它在替你担心什么";
  if (quietSafetyLocked) statusText = "当前已开启静音稳态，声波已平放，按你的节奏慢慢写即可";
  else if (clearedCount === 1) statusText = "已拨散 1 / 3 层墨雾：看见担心后，刺耳尖峰正在收拢";
  else if (clearedCount === 2) statusText = "已拨散 2 / 3 层墨雾：谢过提醒后，声波明显转柔";
  else if (clearedCount === 3) statusText = "三层墨雾已散：声波转为青瓷缓波，温和行动已经就位";

  return {
    clearedCount,
    calmPct,
    tone,
    statusText,
    bars,
    steps: [
      { key: "worry", num: "01", label: "听见担心", cleared: worry },
      { key: "thanks", num: "02", label: "感谢提醒散墨雾", cleared: thanks },
      { key: "decision", num: "03", label: "定下温和行动", cleared: decision },
    ],
  };
}

function buildRefereeNoiseGauge(summary) {
  const totalCount = Number(summary && summary.totalCount) || 0;
  const avgVolume = Number(summary && summary.avgVolume) || 0;
  const lowVolumeCount = Number(summary && summary.lowVolumeCount) || 0;
  const hasData = totalCount > 0;
  const avgDrop = hasData ? Number(Math.max(0, 10 - avgVolume).toFixed(1)) : 0;
  return {
    hasData,
    avgVolume,
    avgVolumePct: hasData ? Math.max(4, Math.min(100, Math.round(avgVolume * 10))) : 0,
    avgDrop,
    lowVolumeCount,
    calmRatioPct: hasData ? Math.round((lowVolumeCount / totalCount) * 100) : 0,
    headline: hasData
      ? `平均降噪至 ${avgVolume} / 10（比 10 格满噪轻了 ${avgDrop} 格）`
      : "完成一次调音后，这里会亮起你的专属降噪刻度",
  };
}

function buildExperimentLadderRuler(dialValue = 3) {
  const val = Math.max(2, Math.min(6, Math.round(Number(dialValue) || 3)));
  const band = val <= 3 ? "mild" : "moderate";
  return {
    dialValue: val,
    band,
    pointerPct: val * 10,
    zoneTitle: band === "mild" ? "温和拉伸安全区（2 到 3 分）" : "进阶拉伸尝试区（4 到 6 分）",
    zoneHint: band === "mild"
      ? "带 2 到 3 分紧张也算赢，重点是亲眼看看真实后果"
      : "4 到 6 分略带心跳但仍在安全红线内，做完核对最能松动担忧",
    dialSteps: [2, 3, 4, 5, 6].map((n) => ({
      value: n,
      label: `${n} 分`,
      band: n <= 3 ? "mild" : "moderate",
      active: n === val,
    })),
  };
}

function buildMasterySummaryBar(masteryMap, catalog = []) {
  const base = pf.mergeWorkshopMastery(masteryMap, null);
  return (Array.isArray(catalog) ? catalog : []).map((item) => {
    const entry = base[item.key] || {};
    const l1 = Number(entry.l1) || 0;
    const l2 = Number(entry.l2) || 0;
    const l3 = Number(entry.l3) || 0;
    const total = Math.max(Number(entry.count) || 0, l1 + l2 + l3);
    return {
      key: item.key,
      shortLabel: item.shortLabel,
      total,
      badgeText: total > 0 ? `${total} 次` : "轻起步",
    };
  });
}

module.exports = {
  PIE_CANVAS_SIZE: pieCanvas.PIE_CANVAS_SIZE,
  PIE_CENTER: pieCanvas.PIE_CENTER,
  PIE_RADIUS: pieCanvas.PIE_RADIUS,
  computePieAngles: pieCanvas.computePieAngles,
  hitTestPieSlice: pieCanvas.hitTestPieSlice,
  drawInteractivePieCanvas: pieCanvas.drawInteractivePieCanvas,
  drawPieExportPoster: pieCanvas.drawPieExportPoster,
  savePiePosterToAlbum: pieCanvas.savePiePosterToAlbum,
  buildPieComparisonBarData,
  buildPieLooseningArc,
  buildRefereeMistWaveState,
  buildRefereeNoiseGauge,
  buildExperimentLadderRuler,
  buildExperimentGapBarData,
  buildMasterySummaryBar,
};
