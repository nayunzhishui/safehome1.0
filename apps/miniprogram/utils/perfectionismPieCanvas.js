// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 自我价值饼图 Canvas 2D 几何计算、交互绘制与手账海报导出至相册。

const { PIE_SLICE_COLORS, computePieBoundaries, normalizePieSlices } = require("./perfectionismFlow");

const PIE_CANVAS_SIZE = 240;
const PIE_CENTER = 120;
const PIE_RADIUS = 86;
const PIE_EXPORT_WIDTH = 1080;
const PIE_EXPORT_HEIGHT = 1350;
const PIE_EXPORT_FOOTER = "心安处 家庭情绪陪伴手账 / 仅存本机用于自我观察";

function computePieAngles(slices) {
  let start = -Math.PI / 2;
  return (slices || []).map((slice) => {
    const sweep = ((Number(slice.pct) || 0) / 100) * Math.PI * 2;
    const end = start + sweep;
    const geom = { id: slice.id, start, end, mid: start + sweep / 2 };
    start = end;
    return geom;
  });
}

function hitTestPieSlice(geoms, x, y, center = PIE_CENTER, radius = PIE_RADIUS) {
  const dx = x - center;
  const dy = y - center;
  if (Math.sqrt(dx * dx + dy * dy) > radius + 26) return null;
  let angle = Math.atan2(dy, dx);
  if (angle < -Math.PI / 2) angle += Math.PI * 2;
  return (geoms || []).find((g) => angle >= g.start && angle <= g.end) || (geoms && geoms[0]) || null;
}

function drawInteractivePieCanvas(ctx, options = {}) {
  const slices = Array.isArray(options.slices) ? options.slices : [];
  if (!ctx || !slices.length) return;
  const width = options.width || PIE_CANVAS_SIZE;
  const height = options.height || PIE_CANVAS_SIZE;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.round(Math.min(width, height) * (PIE_RADIUS / PIE_CANVAS_SIZE));
  const labelRadius = Math.round(radius * 0.62);
  const pulledId = options.pulledSliceId || "";
  const dragId = options.dragSliceId || "";
  const dragOffset = options.dragOffset !== undefined ? options.dragOffset : null;
  const activeBoundaryIdx = options.activeBoundaryIdx !== undefined ? options.activeBoundaryIdx : -1;

  ctx.clearRect(0, 0, width, height);
  let startAngle = -Math.PI / 2;
  slices.forEach((slice, idx) => {
    const sweep = ((Number(slice.pct) || 0) / 100) * Math.PI * 2;
    const endAngle = startAngle + sweep;
    const mid = startAngle + sweep / 2;
    const offset = dragId === slice.id && dragOffset !== null ? dragOffset : (pulledId === slice.id ? 12 : 0);
    const dx = Math.cos(mid) * offset;
    const dy = Math.sin(mid) * offset;

    ctx.beginPath();
    ctx.moveTo(cx + dx, cy + dy);
    ctx.arc(cx + dx, cy + dy, radius, startAngle, endAngle);
    ctx.closePath();
    ctx.fillStyle = slice.color || PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length];
    ctx.fill();
    ctx.strokeStyle = "#FFFDF9";
    ctx.lineWidth = 2;
    ctx.stroke();

    if (Number(slice.pct) >= 10) {
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "500 12px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${slice.pct}%`, cx + dx + Math.cos(mid) * labelRadius, cy + dy + Math.sin(mid) * labelRadius);
    }
    startAngle = endAngle;
  });

  if (slices.length >= 2) {
    computePieBoundaries(slices).forEach((b) => {
      const isActive = b.boundaryIndex === activeBoundaryIdx;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(b.angle) * radius, cy + Math.sin(b.angle) * radius, isActive ? 8 : 6, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? "#23666E" : "#FFFDF9";
      ctx.fill();
      ctx.strokeStyle = "#23666E";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }
}

function drawRoundedBox(ctx, x, y, w, h, r, fill, stroke) {
  if (typeof ctx.quadraticCurveTo === "function") {
    const rd = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rd, y);
    ctx.lineTo(x + w - rd, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rd);
    ctx.lineTo(x + w, y + h - rd);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rd, y + h);
    ctx.lineTo(x + rd, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rd);
    ctx.lineTo(x, y + rd);
    ctx.quadraticCurveTo(x, y, x + rd, y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
    return;
  }
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
  if (stroke && typeof ctx.strokeRect === "function") { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h); }
}

function wrapPosterText(text, maxChars, maxLines) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const lines = [];
  let cur = "";
  let units = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const step = ch.charCodeAt(0) > 255 ? 1 : 0.55;
    if (units + step > maxChars && cur) {
      lines.push(cur);
      cur = ch;
      units = step;
      if (lines.length >= maxLines) break;
    } else {
      cur += ch;
      units += step;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function drawPieExportPoster(ctx, options = {}) {
  if (!ctx) return { ok: false, footer: PIE_EXPORT_FOOTER };
  const width = options.width || PIE_EXPORT_WIDTH;
  const height = options.height || PIE_EXPORT_HEIGHT;
  const modeLabel = String(options.modeLabel || "现在的分配").trim() || "现在的分配";
  const nowSlices = normalizePieSlices(options.nowSlices);
  const easeSlices = Array.isArray(options.easeSlices) && options.easeSlices.length ? normalizePieSlices(options.easeSlices) : nowSlices;
  const slices = modeLabel === "想松动一点" ? easeSlices : nowSlices;
  const note = String(options.note || "").trim().slice(0, 140);
  const deltaRows = options.easeEdited && Array.isArray(options.deltaRows) ? options.deltaRows.filter((d) => d && d.label) : [];

  ctx.fillStyle = "#F4EEE2";
  ctx.fillRect(0, 0, width, height);
  const pad = Math.round(width * 0.056);
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  drawRoundedBox(ctx, pad, pad, cardW, cardH, 36, "#FCF9F2", "#DDD3C0");
  const ix = pad + 56;
  const iw = cardW - 112;

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#23666E";
  ctx.font = "500 28px sans-serif";
  ctx.fillText("松动完美 / 自我价值饼图", ix, pad + 52);

  drawRoundedBox(ctx, ix + iw - 210, pad + 44, 210, 52, 26, "#DFEEEC", null);
  ctx.fillStyle = "#23666E";
  ctx.font = "500 26px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(modeLabel, ix + iw - 105, pad + 70);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#173C43";
  ctx.font = "500 44px serif";
  ctx.fillText("此刻我生活中的几块份量", ix, pad + 112);

  const cx = width / 2;
  const cy = pad + 390;
  const radius = 196;
  let angle = -Math.PI / 2;
  slices.forEach((slice, idx) => {
    const sweep = ((Number(slice.pct) || 0) / 100) * Math.PI * 2;
    const end = angle + sweep;
    const mid = angle + sweep / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, angle, end);
    ctx.closePath();
    ctx.fillStyle = slice.color || PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length];
    ctx.fill();
    ctx.strokeStyle = "#FCF9F2";
    ctx.lineWidth = 4;
    ctx.stroke();
    if (Number(slice.pct) >= 9) {
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "500 26px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${slice.pct}%`, cx + Math.cos(mid) * 125, cy + Math.sin(mid) * 125);
    }
    angle = end;
  });

  let y = cy + radius + 54;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const colW = Math.floor(iw / 2);
  slices.slice(0, 8).forEach((slice, idx) => {
    const x = ix + (idx % 2) * colW;
    const ry = y + Math.floor(idx / 2) * 56;
    ctx.beginPath();
    ctx.arc(x + 12, ry, 10, 0, Math.PI * 2);
    ctx.fillStyle = slice.color || PIE_SLICE_COLORS[idx % PIE_SLICE_COLORS.length];
    ctx.fill();
    ctx.fillStyle = "#173C43";
    ctx.font = "500 28px sans-serif";
    ctx.fillText(`${slice.label} ${slice.pct}%`, x + 34, ry);
  });
  y += Math.ceil(Math.min(slices.length, 8) / 2) * 56 + 24;

  if (deltaRows.length) {
    const lines = wrapPosterText(deltaRows.map((d) => `${d.label} ${d.deltaText}`).join(" / "), 24, 2);
    const boxH = 54 + lines.length * 40;
    drawRoundedBox(ctx, ix, y, iw, boxH, 20, "#DFEEEC", null);
    ctx.fillStyle = "#23666E";
    ctx.font = "500 24px sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText("想松动一点的调整变化", ix + 28, y + 20);
    ctx.fillStyle = "#173C43";
    ctx.font = "400 26px sans-serif";
    lines.forEach((line, i) => ctx.fillText(line, ix + 28, y + 56 + i * 38));
    y += boxH + 24;
  }

  if (note) {
    const lines = wrapPosterText(note, 24, 3);
    drawRoundedBox(ctx, ix, y, iw, 56 + lines.length * 42, 20, "#F6E8D6", null);
    ctx.fillStyle = "#6A4218";
    ctx.font = "500 24px sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText("一句观察", ix + 28, y + 20);
    ctx.fillStyle = "#173C43";
    ctx.font = "400 28px serif";
    lines.forEach((line, i) => ctx.fillText(line, ix + 28, y + 58 + i * 40));
  }

  const fy = pad + cardH - 72;
  ctx.beginPath();
  ctx.moveTo(ix, fy - 22);
  ctx.lineTo(ix + iw, fy - 22);
  ctx.strokeStyle = "#D4CAB7";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#4E6366";
  ctx.font = "400 24px sans-serif";
  ctx.fillText(PIE_EXPORT_FOOTER, width / 2, fy + 14);
  return { ok: true, footer: PIE_EXPORT_FOOTER };
}

function savePiePosterToAlbum(options = {}) {
  const canvas = options.canvas;
  const width = options.width || PIE_EXPORT_WIDTH;
  const height = options.height || PIE_EXPORT_HEIGHT;
  const toast = (title) => { if (typeof wx !== "undefined" && typeof wx.showToast === "function") wx.showToast({ title, icon: "none" }); };
  if (!canvas || typeof canvas.getContext !== "function") { toast("画布尚未就绪，请稍后再试"); return Promise.resolve({ ok: false, reason: "no_canvas" }); }
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve({ ok: false, reason: "no_context" });
  drawPieExportPoster(ctx, { ...options, width, height });
  if (typeof wx === "undefined" || typeof wx.canvasToTempFilePath !== "function") return Promise.resolve({ ok: false, reason: "wx_unavailable" });

  return new Promise((resolve) => {
    wx.canvasToTempFilePath({
      canvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height, fileType: "png",
      success: (res) => {
        const filePath = res && res.tempFilePath;
        if (!filePath || typeof wx.saveImageToPhotosAlbum !== "function") { resolve({ ok: false, reason: "save_unavailable" }); return; }
        wx.saveImageToPhotosAlbum({
          filePath,
          success: () => { toast("已保存手账饼图到相册"); resolve({ ok: true, filePath }); },
          fail: (err) => {
            const msg = String((err && (err.errMsg || err.message)) || "").toLowerCase();
            if (msg.includes("cancel")) { resolve({ ok: false, reason: "cancel" }); return; }
            if (/(auth|deny|denied|privacy)/.test(msg) && typeof wx.showModal === "function") {
              wx.showModal({
                title: "需要相册保存权限",
                content: "这张饼图仅保存到你的手机相册用于自我观察，可在设置里开启相册权限后再试一次。",
                confirmText: "去开启",
                cancelText: "暂不保存",
                success: (m) => { if (m && m.confirm && typeof wx.openSetting === "function") wx.openSetting({}); },
              });
              resolve({ ok: false, reason: "auth_denied" });
              return;
            }
            toast("暂时未能保存到相册，请稍后再试");
            resolve({ ok: false, reason: "save_failed" });
          },
        });
      },
      fail: () => { toast("生成图片失败，请稍后再试"); resolve({ ok: false, reason: "export_failed" }); },
    });
  });
}

module.exports = {
  PIE_CANVAS_SIZE, PIE_CENTER, PIE_RADIUS, PIE_EXPORT_WIDTH, PIE_EXPORT_HEIGHT, PIE_EXPORT_FOOTER,
  computePieAngles, hitTestPieSlice, drawInteractivePieCanvas, drawPieExportPoster, savePiePosterToAlbum,
};
