const { formatTime } = require("./chart");

const COLORS = ["#A5CEC3", "#A5CEC3", "#B4D3C3", "#C3D7C2", "#D2DBC0", "#DED9BC", "#E6D2B4", "#EACAAE", "#ECC1A8", "#ECB8A3", "#EAAE9E"];
const clampLevel = (v) => Math.max(1, Math.min(10, Math.round(Number(v) || 1)));
const clampFloat = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(10, Math.round(Number(v) * 10) / 10)) : 0);
const shortDay = (s) => {
  const m = String(s || "").match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : String(s || "");
};

function buildTrendPoints(range, payload = {}) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const daily = Array.isArray(payload.daily_series) ? payload.daily_series : [];
  if (range !== "today" && daily.length) {
    return daily.map((d, i) => {
      const avg = clampFloat(d.avg ?? d.latest_level);
      return {
        id: `day-${d.date || i}`,
        label: shortDay(d.date),
        fullLabel: d.date || shortDay(d.date),
        level: avg,
        levelInt: clampLevel(avg),
        displayLevel: `日均 ${avg} / 10`,
        rangeMeta: d.count > 1 ? `共 ${d.count} 次，范围 ${d.min}–${d.max}` : "当天记录 1 次",
        emotion: String(d.latest_emotion || ""),
        brief: String(d.latest_note || ""),
      };
    });
  }
  return items.map((r, i) => {
    const level = clampFloat(r.intensity_level);
    const t = formatTime(r.created_at);
    const d = shortDay(r.created_at);
    return {
      id: r.id || `pt-${i}`,
      label: range === "today" ? t : d,
      fullLabel: range === "today" ? `今天 ${t}` : `${d} ${t}`,
      level,
      levelInt: clampLevel(level),
      displayLevel: `强度 ${level} / 10`,
      rangeMeta: "",
      emotion: String(r.emotion_label || ""),
      brief: String(r.brief_text || ""),
    };
  });
}

function drawThermometerRibbon(ctx, width, height, points = [], selectedIndex = -1) {
  ctx.clearRect(0, 0, width, height);
  if (!points.length) return [];
  const pL = 32, pR = 16, pT = 14, pB = 28;
  const pW = Math.max(40, width - pL - pR);
  const pH = Math.max(40, height - pT - pB);
  const yFor = (v) => pT + pH * (1 - Math.max(0, Math.min(10, v)) / 10);

  ctx.save();
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  [10, 5, 0].forEach((tk) => {
    const y = yFor(tk);
    ctx.strokeStyle = tk === 0 ? "#E7E1D6" : "rgba(231,225,214,0.85)";
    ctx.lineWidth = 1;
    if (ctx.setLineDash) ctx.setLineDash(tk === 5 ? [3, 3] : []);
    ctx.beginPath();
    ctx.moveTo(pL, y);
    ctx.lineTo(width - pR, y);
    ctx.stroke();
    ctx.fillStyle = "#536E73";
    ctx.fillText(String(tk), pL - 7, y);
  });
  if (ctx.setLineDash) ctx.setLineDash([]);
  ctx.restore();

  const n = points.length;
  const coords = points.map((pt, i) => ({
    x: n === 1 ? pL + pW / 2 : pL + (pW * i) / (n - 1),
    y: yFor(pt.level),
    index: i,
    point: pt,
  }));

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    if (n === 2) {
      ctx.lineTo(coords[1].x, coords[1].y);
    } else if (n > 2) {
      for (let i = 0; i < n - 1; i += 1) {
        const a = coords[Math.max(0, i - 1)], b = coords[i], c = coords[i + 1], d = coords[Math.min(n - 1, i + 2)];
        const c1y = Math.max(pT, Math.min(pT + pH, b.y + (c.y - a.y) / 6));
        const c2y = Math.max(pT, Math.min(pT + pH, c.y - (d.y - b.y) / 6));
        ctx.bezierCurveTo(b.x + (c.x - a.x) / 6, c1y, c.x - (d.x - b.x) / 6, c2y, c.x, c.y);
      }
    }
  };

  if (n >= 2) {
    const g = ctx.createLinearGradient(0, pT, 0, pT + pH);
    g.addColorStop(0, "rgba(35,102,110,0.22)");
    g.addColorStop(1, "rgba(35,102,110,0.01)");
    trace();
    ctx.lineTo(coords[n - 1].x, pT + pH);
    ctx.lineTo(coords[0].x, pT + pH);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    trace();
    ctx.strokeStyle = "#23666E";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  } else {
    const o = coords[0];
    ctx.fillStyle = "rgba(35,102,110,0.1)";
    ctx.beginPath();
    ctx.arc(o.x, o.y, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(35,102,110,0.28)";
    ctx.lineWidth = 1.5;
    if (ctx.setLineDash) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pL + 10, o.y);
    ctx.lineTo(width - pR - 10, o.y);
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
  }

  const active = selectedIndex >= 0 && selectedIndex < n ? selectedIndex : n - 1;
  const ac = coords[active];
  if (ac) {
    ctx.strokeStyle = "rgba(35,102,110,0.28)";
    ctx.lineWidth = 1;
    if (ctx.setLineDash) ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(ac.x, ac.y + 8);
    ctx.lineTo(ac.x, pT + pH);
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
  }

  coords.forEach((c) => {
    const sel = c.index === active;
    if (sel) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(35,102,110,0.16)";
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(c.x, c.y, sel ? 5.5 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = COLORS[c.point.levelInt] || "#23666E";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#FFFDF9";
    ctx.stroke();
  });

  const step = n <= 5 ? 1 : Math.ceil(n / 4);
  ctx.fillStyle = "#536E73";
  ctx.font = "11px sans-serif";
  ctx.textBaseline = "top";
  coords.forEach((c, idx) => {
    if (idx !== 0 && idx !== n - 1 && idx % step !== 0) return;
    ctx.textAlign = idx === 0 && n > 1 ? "left" : idx === n - 1 && n > 1 ? "right" : "center";
    ctx.fillText(c.point.label, c.x, pT + pH + 8);
  });
  return coords;
}

module.exports = { clampLevel, buildTrendPoints, drawThermometerRibbon };
