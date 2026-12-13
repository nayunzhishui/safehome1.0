// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
const { formatTime } = require("./chart");
const C = ["#8FC6B8","#A5CEC3","#B4D3C3","#C3D7C2","#D2DBC0","#DED9BC","#E6D2B4","#EACAAE","#ECC1A8","#ECB8A3","#EAAE9E"];
const nil = (v) => v == null || v === "" || typeof v === "boolean";
const clampLevel = (v) => (nil(v) || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(10, Math.round(Number(v)))));
const cF = (v) => (nil(v) || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(10, Math.round(Number(v) * 10) / 10)));
const isoD = (s) => ((String(s || "").match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || "");
const md = (s) => { const m = String(s || "").match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${+m[1]}/${+m[2]}` : String(s || ""); };
const med = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10; };
const lvTxt = (lv, pre) => (lv === null ? "未记录" : lv === 0 ? `${pre}0 分平静` : `${pre}${lv} / 10`);

function buildTrendPoints(range, p = {}) {
  const items = Array.isArray(p.items) ? p.items : [], daily = Array.isArray(p.daily_series) ? p.daily_series : [];
  if (range !== "today" && daily.length) {
    return daily.map((d, i) => {
      const avg = cF(!nil(d.avg) ? d.avg : d.latest_level);
      return {
        id: `day-${d.date || i}`, date: isoD(d.date), label: md(d.date), fullLabel: d.date || md(d.date),
        level: avg, levelInt: clampLevel(avg), displayLevel: lvTxt(avg, "日均 "),
        rangeMeta: d.count > 1 ? `共 ${d.count} 次，范围 ${d.min}–${d.max}` : d.count === 1 ? "当天记录 1 次" : "",
        emotion: String(d.latest_emotion || ""), brief: String(d.latest_note || ""),
      };
    });
  }
  return items.map((r, i) => {
    const lv = cF(r.intensity_level), t = formatTime(r.created_at), d = md(r.created_at);
    return {
      id: r.id || `pt-${i}`, date: isoD(r.created_at), label: range === "today" ? t : d,
      fullLabel: range === "today" ? `今天 ${t}` : `${d} ${t}`, level: lv, levelInt: clampLevel(lv),
      displayLevel: lvTxt(lv, "强度 "), rangeMeta: "", emotion: String(r.emotion_label || ""), brief: String(r.brief_text || ""),
    };
  });
}

function buildPeriodCurvePoints(days = [], win = 30) {
  const list = Array.isArray(days) ? days : [];
  if (!list.length) return [];
  if (+win === 90 || list.length > 35) {
    const out = [];
    for (let i = 0; i < list.length; i += 3) {
      const sl = list.slice(i, i + 3), vals = [], dayIndices = [];
      let count = 0, primaryDayIndex = i;
      sl.forEach((d, k) => {
        const idx = i + k, c = +(d && d.count) || 0, lv = d ? cF(d.median_intensity) : null;
        dayIndices.push(idx); count += c;
        if (lv !== null) { vals.push(lv); primaryDayIndex = idx; } else if (c > 0) primaryDayIndex = idx;
      });
      const lv = vals.length ? med(vals) : null;
      const s = String((sl[0] && sl[0].date) || ""), e = String((sl[sl.length - 1] && sl[sl.length - 1].date) || s);
      out.push({
        id: `b-${i}`, date: s, endDate: e, label: md(s), fullLabel: s === e ? s : `${md(s)}–${md(e)}`,
        level: lv, levelInt: clampLevel(lv), count, dayIndices, primaryDayIndex, displayLevel: lv === 0 ? "0 分平静" : lvTxt(lv, "中位 "),
      });
    }
    return out;
  }
  return list.map((d, i) => {
    const lv = d ? cF(d.median_intensity) : null, date = String((d && d.date) || "");
    return {
      id: `d-${date || i}`, date, label: md(date), fullLabel: date || md(date), level: lv, levelInt: clampLevel(lv),
      count: +(d && d.count) || 0, dayIndex: i, primaryDayIndex: i, displayLevel: lv === 0 ? "0 分平静" : lvTxt(lv, "中位 "),
    };
  });
}

function traceSeg(ctx, seg, pT, pH) {
  ctx.beginPath(); ctx.moveTo(seg[0].x, seg[0].y);
  if (seg.length === 2) return ctx.lineTo(seg[1].x, seg[1].y);
  for (let i = 0; i < seg.length - 1; i += 1) {
    const a = seg[Math.max(0, i - 1)], b = seg[i], c = seg[i + 1], d = seg[Math.min(seg.length - 1, i + 2)];
    ctx.bezierCurveTo(b.x + (c.x - a.x) / 6, Math.max(pT, Math.min(pT + pH, b.y + (c.y - a.y) / 6)),
      c.x - (d.x - b.x) / 6, Math.max(pT, Math.min(pT + pH, c.y - (d.y - b.y) / 6)), c.x, c.y);
  }
}

function drawThermometerRibbon(ctx, w, h, pts = [], selIdx = -1) {
  ctx.clearRect(0, 0, w, h);
  if (!pts.length) return [];
  const pL = 32, pR = 16, pT = 14, pB = 28, pW = Math.max(40, w - pL - pR), pH = Math.max(40, h - pT - pB);
  const yFor = (v) => pT + pH * (1 - Math.max(0, Math.min(10, v)) / 10), dash = (d) => ctx.setLineDash && ctx.setLineDash(d);
  ctx.save(); ctx.font = "11px sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
  [10, 5, 0].forEach((tk) => {
    const y = yFor(tk); ctx.strokeStyle = tk ? "rgba(231,225,214,0.85)" : "#E7E1D6"; ctx.lineWidth = 1; dash(tk === 5 ? [3, 3] : []);
    ctx.beginPath(); ctx.moveTo(pL, y); ctx.lineTo(w - pR, y); ctx.stroke();
    ctx.fillStyle = "#536E73"; ctx.fillText(String(tk), pL - 7, y);
  });
  dash([]); ctx.restore();
  const n = pts.length, xFor = (i) => (n === 1 ? pL + pW / 2 : pL + (pW * i) / (n - 1)), runs = [], coords = [];
  let run = [];
  for (let i = 0; i < n; i += 1) {
    const pt = pts[i], lv = pt ? cF(pt.level) : null;
    if (lv === null) { if (run.length) { runs.push(run); run = []; } continue; }
    const li = clampLevel(!nil(pt.levelInt) ? pt.levelInt : lv), nd = { x: xFor(i), y: yFor(lv), index: i, point: pt, li: li === null ? 0 : li };
    run.push(nd); coords.push(nd);
  }
  if (run.length) runs.push(run);
  const g = ctx.createLinearGradient ? ctx.createLinearGradient(0, pT, 0, pT + pH) : null;
  if (g) { g.addColorStop(0, "rgba(35,102,110,0.22)"); g.addColorStop(1, "rgba(35,102,110,0.01)"); }
  runs.forEach((seg) => {
    if (seg.length >= 2) {
      traceSeg(ctx, seg, pT, pH); ctx.lineTo(seg[seg.length - 1].x, pT + pH); ctx.lineTo(seg[0].x, pT + pH); ctx.closePath();
      ctx.fillStyle = g || "rgba(35,102,110,0.08)"; ctx.fill();
      traceSeg(ctx, seg, pT, pH); ctx.strokeStyle = "#23666E"; ctx.lineWidth = 2.4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
    } else {
      const o = seg[0]; ctx.fillStyle = "rgba(35,102,110,0.12)"; ctx.beginPath(); ctx.arc(o.x, o.y, coords.length === 1 ? 16 : 11, 0, Math.PI * 2); ctx.fill();
      if (coords.length === 1) {
        ctx.strokeStyle = "rgba(35,102,110,0.28)"; ctx.lineWidth = 1.5; dash([4, 4]);
        ctx.beginPath(); ctx.moveTo(pL + 10, o.y); ctx.lineTo(w - pR - 10, o.y); ctx.stroke(); dash([]);
      }
    }
  });
  const ac = coords.find((c) => c.index === selIdx) || coords[coords.length - 1] || null;
  if (ac && ac.y + 8 < pT + pH) {
    ctx.strokeStyle = "rgba(35,102,110,0.28)"; ctx.lineWidth = 1; dash([2, 3]);
    ctx.beginPath(); ctx.moveTo(ac.x, ac.y + 8); ctx.lineTo(ac.x, pT + pH); ctx.stroke(); dash([]);
  }
  coords.forEach((c) => {
    const sel = Boolean(ac && c.index === ac.index);
    if (sel) { ctx.beginPath(); ctx.arc(c.x, c.y, 10, 0, Math.PI * 2); ctx.fillStyle = "rgba(35,102,110,0.16)"; ctx.fill(); }
    ctx.beginPath(); ctx.arc(c.x, c.y, sel ? 5.5 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = C[c.li] || C[0]; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#FFFDF9"; ctx.stroke();
  });
  const step = n <= 5 ? 1 : n <= 8 ? 2 : Math.ceil(n / 4);
  ctx.fillStyle = "#536E73"; ctx.font = "11px sans-serif"; ctx.textBaseline = "top";
  pts.forEach((pt, i) => {
    if (!pt || !pt.label) return;
    if (i && i !== n - 1 && (i % step !== 0 || n - 1 - i < Math.ceil(step * 0.75))) return;
    ctx.textAlign = !i && n > 1 ? "left" : i === n - 1 && n > 1 ? "right" : "center";
    ctx.fillText(pt.label, xFor(i), pT + pH + 8);
  });
  return coords.map(({ x, y, index, point }) => ({ x, y, index, point }));
}

module.exports = { clampLevel, buildTrendPoints, buildPeriodCurvePoints, drawThermometerRibbon };
