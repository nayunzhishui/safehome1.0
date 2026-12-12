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
  buildExperimentGapBarData,
  buildMasterySummaryBar,
};
