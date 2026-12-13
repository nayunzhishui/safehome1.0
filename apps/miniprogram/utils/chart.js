const pad2 = (n) => String(n).padStart(2, "0");

function parseLocalDate(isoText) {
  if (!isoText || typeof isoText !== "string") return null;
  const raw = isoText.trim();
  if (!raw) return null;
  if (/(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(raw)) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return {
      y: d.getFullYear(),
      m: d.getMonth() + 1,
      d: d.getDate(),
      hh: d.getHours(),
      mm: d.getMinutes(),
      hasTime: /[T\s]\d{2}:\d{2}/.test(raw),
    };
  }
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  if (!m) return null;
  return {
    y: Number(m[1]),
    m: Number(m[2]),
    d: Number(m[3]),
    hh: m[4] !== undefined ? Number(m[4]) : 0,
    mm: m[5] !== undefined ? Number(m[5]) : 0,
    hasTime: Boolean(m[4] && m[5]),
  };
}

function formatTime(isoText) {
  if (!isoText || typeof isoText !== "string") return "";
  const p = parseLocalDate(isoText);
  if (p) return p.hasTime ? `${pad2(p.hh)}:${pad2(p.mm)}` : "";
  const timePart = isoText.includes("T") ? isoText.split("T")[1] : isoText.split(" ")[1] || "";
  return timePart.slice(0, 5);
}

function formatLocalDateParts(isoText) {
  const p = parseLocalDate(isoText);
  if (!p) return { ym: "", dayNum: "--", monthText: "待补充", mdText: "", timeText: formatTime(isoText) };
  return {
    ym: `${p.y}-${pad2(p.m)}`,
    dayNum: pad2(p.d),
    monthText: `${p.m}月`,
    mdText: `${p.m}/${p.d}`,
    timeText: p.hasTime ? `${pad2(p.hh)}:${pad2(p.mm)}` : "",
  };
}

function formatLocalMD(isoText) {
  return formatLocalDateParts(isoText).mdText;
}

function formatLocalMDHM(isoText) {
  const p = formatLocalDateParts(isoText);
  return p.mdText && p.timeText ? `${p.mdText} ${p.timeText}` : (p.mdText || p.timeText);
}

function prepareLinePoints(items = [], width = 320, height = 160, padding = 24) {
  const safeWidth = Math.max(width, 120);
  const safeHeight = Math.max(height, 100);
  const innerWidth = Math.max(safeWidth - padding * 2, 1);
  const innerHeight = Math.max(safeHeight - padding * 2, 1);
  const points = items.map((item, index) => {
    const x = items.length <= 1 ? padding + innerWidth / 2 : padding + (innerWidth * index) / (items.length - 1);
    const raw = item && item.intensity_level;
    const level = raw === null || raw === undefined || raw === "" ? 0 : Number(raw);
    const clamped = Number.isFinite(level) ? Math.max(0, Math.min(level, 10)) : 0;
    const y = padding + innerHeight - (clamped / 10) * innerHeight;
    return { ...item, x, y, label: formatTime(item.created_at) };
  });
  return { width: safeWidth, height: safeHeight, padding, points, yTicks: [0, 5, 10] };
}

function hitTestPoint(points = [], x, y, radius = 18) {
  let hit = null;
  let bestDistance = Infinity;
  points.forEach((point) => {
    const distance = Math.sqrt((point.x - x) ** 2 + (point.y - y) ** 2);
    if (distance <= radius && distance < bestDistance) {
      hit = point;
      bestDistance = distance;
    }
  });
  return hit;
}

module.exports = {
  parseLocalDate,
  formatLocalDateParts,
  formatLocalMD,
  formatLocalMDHM,
  formatTime,
  hitTestPoint,
  prepareLinePoints,
};
