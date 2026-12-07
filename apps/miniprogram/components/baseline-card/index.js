// B3 个人基线：带 0-10 手账标尺轨、个人常见区间色带与中位点，只与自己对照。
function clampPercent(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num * 10)));
}

function fmtScore(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return "-";
  return Number.isInteger(num) ? String(num) : String(Math.round(num * 10) / 10);
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    baseline: { type: Object, value: null }, // GET /api/insights/baseline 的返回
  },
  data: {
    waitingText: "",
    medianText: "-",
    q1Text: "-",
    q3Text: "-",
    bandLeft: 0,
    bandWidth: 0,
    medianLeft: 50,
  },
  observers: {
    baseline(value) {
      if (!value) {
        this.setData({ waitingText: "" });
        return;
      }
      if (value.available) {
        const q1Pct = clampPercent(value.q1);
        const q3Pct = Math.max(q1Pct, clampPercent(value.q3));
        const medPct = clampPercent(value.median);
        this.setData({
          waitingText: "",
          medianText: fmtScore(value.median),
          q1Text: fmtScore(value.q1),
          q3Text: fmtScore(value.q3),
          bandLeft: q1Pct,
          bandWidth: Math.max(6, q3Pct - q1Pct),
          medianLeft: Math.max(2, Math.min(98, medPct)),
        });
        return;
      }
      const needRecords = Math.max(0, Number(value.need_records) || 0);
      const needDays = Math.max(0, Number(value.need_days) || 0);
      let waitingText = "继续记录后就能看到你自己的基线";
      if (needRecords > 0 && needDays > 0) {
        waitingText = `再记 ${needRecords} 次、再过 ${needDays} 天，就能看到你自己的基线`;
      } else if (needDays > 0) {
        waitingText = `再过 ${needDays} 天，就能看到你自己的基线`;
      } else if (needRecords > 0) {
        waitingText = `再记 ${needRecords} 次，就能看到你自己的基线`;
      }
      this.setData({ waitingText });
    },
  },
});
