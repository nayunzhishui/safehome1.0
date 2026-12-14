// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 微信小程序 tools 分包宣纸水墨手账留念图 Canvas 2D 渲染工具（零外部依赖，纯 CommonJS）。
// 隐私红线：仅从 export_card_summary 公开标签与次数汇总绘出留念图，绝不读取日记原文、姓名或账号标识。

const PALETTE = Object.freeze({
  paper: "#F4EEE2",
  sheet: "#FCF9F2",
  ink: "#173C43",
  inkSoft: "#31545A",
  muted: "#536E73",
  celadon: "#23666E",
  celadonDeep: "#195159",
  celadonBg: "#DFEEEC",
  celadonBorder: "#B5D2CD",
  warmBg: "#F6E8D6",
  warmBorder: "#DCC5A7",
  warmInk: "#6A4218",
  rule: "#DDD3C0",
  roller: "#D5CDC0",
  sealRed: "#8A2F2A",
});

const FONT_SANS = '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
const FONT_SERIF = '"Noto Serif SC", "Songti SC", Georgia, serif';
const CLOSING_QUOTE = "不必满分，每一次停下来照看自己都算数";

function roundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitLine(ctx, rawText, maxWidth) {
  const text = String(rawText || "").trim();
  if (!text) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let out = "";
  for (let i = 0; i < chars.length; i += 1) {
    const candidate = out + chars[i];
    if (ctx.measureText(candidate + "…").width > maxWidth) {
      return (out || chars[0]) + "…";
    }
    out = candidate;
  }
  return out;
}

function drawRoller(ctx, x, y, w) {
  ctx.fillStyle = PALETTE.roller;
  roundedRectPath(ctx, x + 12, y + 3, w - 24, 10, 5);
  ctx.fill();
  ctx.fillStyle = PALETTE.celadon;
  roundedRectPath(ctx, x, y, 16, 16, 4);
  ctx.fill();
  roundedRectPath(ctx, x + w - 16, y, 16, 16, 4);
  ctx.fill();
}

function drawInkScrollKeepsake(ctx, width, height, payload) {
  if (!ctx) return false;
  const data = payload && typeof payload === "object" ? payload : {};
  const w = Number(width) > 0 ? Number(width) : 600;
  const h = Number(height) > 0 ? Number(height) : 860;
  const windowDays = Number(data.windowDays) === 30 || Number(data.windowDays) === 90 ? Number(data.windowDays) : 7;
  const startDate = String(data.startDate || "").trim();
  const endDate = String(data.endDate || "").trim();

  const rawCounts = data.workshopCounts && typeof data.workshopCounts === "object" ? data.workshopCounts : {};
  const workshopEntries = Object.keys(rawCounts)
    .map((title) => [String(title || "").trim(), Number(rawCounts[title]) || 0])
    .filter((pair) => pair[0] && pair[1] > 0)
    .slice(0, 10);

  const easedTiles = (Array.isArray(data.easedTiles) ? data.easedTiles : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 6);

  const effectiveTitles = (Array.isArray(data.effectiveCardTitles) ? data.effectiveCardTitles : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 4);

  ctx.clearRect(0, 0, w, h);

  // Rice-paper ground
  ctx.fillStyle = PALETTE.paper;
  ctx.fillRect(0, 0, w, h);

  // Top & bottom subtle scroll rollers
  drawRoller(ctx, 18, 18, w - 36);
  drawRoller(ctx, 18, h - 34, w - 36);

  // Inner sheet
  const sx = 34;
  const sy = 44;
  const sw = w - 68;
  const sh = h - 88;
  ctx.fillStyle = PALETTE.sheet;
  roundedRectPath(ctx, sx, sy, sw, sh, 12);
  ctx.fill();
  ctx.strokeStyle = PALETTE.rule;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.strokeStyle = PALETTE.roller;
  ctx.lineWidth = 0.8;
  roundedRectPath(ctx, sx + 10, sy + 10, sw - 20, sh - 20, 8);
  ctx.stroke();

  const lx = sx + 32;
  const cw = sw - 64;

  // Header
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = PALETTE.celadon;
  ctx.font = "500 13px " + FONT_SANS;
  ctx.fillText("心安处 宣纸水墨手账留念", lx, sy + 38);

  ctx.fillStyle = PALETTE.ink;
  ctx.font = "600 24px " + FONT_SERIF;
  ctx.fillText("近 " + windowDays + " 天松动留痕", lx, sy + 72);

  ctx.fillStyle = PALETTE.muted;
  ctx.font = "400 12px " + FONT_SANS;
  const spanText = startDate && endDate ? "周期：" + startDate + " 至 " + endDate : "周期：近 " + windowDays + " 天";
  ctx.fillText(spanText, lx, sy + 96);

  // Top-right vermilion seal
  const sealSize = 50;
  const sealX = sx + sw - 32 - sealSize;
  const sealY = sy + 28;
  ctx.save();
  ctx.strokeStyle = PALETTE.sealRed;
  ctx.lineWidth = 2;
  roundedRectPath(ctx, sealX, sealY, sealSize, sealSize, 8);
  ctx.stroke();
  ctx.lineWidth = 0.8;
  roundedRectPath(ctx, sealX + 4, sealY + 4, sealSize - 8, sealSize - 8, 5);
  ctx.stroke();
  ctx.fillStyle = PALETTE.sealRed;
  ctx.font = "600 15px " + FONT_SERIF;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("松动", sealX + sealSize / 2, sealY + 17);
  ctx.fillText("留痕", sealX + sealSize / 2, sealY + 34);
  ctx.restore();

  // Divider
  let y = sy + 112;
  ctx.strokeStyle = PALETTE.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(lx, y);
  ctx.lineTo(lx + cw, y);
  ctx.stroke();

  // Section 1: Workshop stamps (up to all 10 workshops: 5 rows x 2 cols)
  y += 24;
  ctx.fillStyle = PALETTE.celadonDeep;
  ctx.font = "600 15px " + FONT_SERIF;
  ctx.fillText("工坊落印", lx, y);
  y += 12;

  if (workshopEntries.length) {
    const colGap = 10;
    const rowGap = 7;
    const colW = Math.floor((cw - colGap) / 2);
    const pillH = 30;
    for (let i = 0; i < workshopEntries.length; i += 1) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const px = lx + col * (colW + colGap);
      const py = y + row * (pillH + rowGap);
      ctx.fillStyle = PALETTE.celadonBg;
      roundedRectPath(ctx, px, py, colW, pillH, 8);
      ctx.fill();
      ctx.strokeStyle = PALETTE.celadonBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      const countText = workshopEntries[i][1] + " 次";
      ctx.fillStyle = PALETTE.celadon;
      ctx.font = "600 12px " + FONT_SANS;
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      const countW = ctx.measureText(countText).width;
      ctx.fillText(countText, px + colW - 10, py + pillH / 2);

      ctx.fillStyle = PALETTE.ink;
      ctx.font = "500 12px " + FONT_SANS;
      ctx.textAlign = "left";
      ctx.fillText(fitLine(ctx, workshopEntries[i][0], Math.max(60, colW - 28 - countW)), px + 10, py + pillH / 2);
      ctx.textBaseline = "alphabetic";
    }
    const rows = Math.ceil(workshopEntries.length / 2);
    y += rows * (pillH + rowGap) - rowGap + 24;
  } else {
    y += 16;
    ctx.fillStyle = PALETTE.muted;
    ctx.font = "400 13px " + FONT_SANS;
    ctx.fillText("这一阶段以休整为主，随时可挑一间顺手工坊留下一枚墨印。", lx, y);
    y += 26;
  }

  // Section 2: Eased 9-grid tiles
  ctx.fillStyle = PALETTE.celadonDeep;
  ctx.font = "600 15px " + FONT_SERIF;
  ctx.fillText("九宫格松动线索", lx, y);
  y += 12;

  if (easedTiles.length) {
    let tx = lx;
    let ty = y;
    const chipH = 25;
    const chipRowStep = 32;
    ctx.font = "500 12px " + FONT_SANS;
    for (let i = 0; i < easedTiles.length; i += 1) {
      const label = fitLine(ctx, easedTiles[i], cw - 24);
      const chipW = Math.min(cw, ctx.measureText(label).width + 20);
      if (tx + chipW > lx + cw) {
        tx = lx;
        ty += chipRowStep;
      }
      ctx.fillStyle = PALETTE.warmBg;
      roundedRectPath(ctx, tx, ty, chipW, chipH, 12.5);
      ctx.fill();
      ctx.strokeStyle = PALETTE.warmBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = PALETTE.warmInk;
      ctx.textBaseline = "middle";
      ctx.fillText(label, tx + 10, ty + chipH / 2);
      ctx.textBaseline = "alphabetic";
      tx += chipW + 8;
    }
    y = ty + chipH + 24;
  } else {
    y += 16;
    ctx.fillStyle = PALETTE.muted;
    ctx.font = "400 13px " + FONT_SANS;
    ctx.fillText("完成两次不同日期的九宫格自测后，这里会标出已经松动之处。", lx, y);
    y += 26;
  }

  // Section 3: Effective cards
  ctx.fillStyle = PALETTE.celadonDeep;
  ctx.font = "600 15px " + FONT_SERIF;
  ctx.fillText("实测管用练卡", lx, y);
  y += 20;

  if (effectiveTitles.length) {
    ctx.font = "400 13px " + FONT_SANS;
    for (let i = 0; i < effectiveTitles.length; i += 1) {
      ctx.fillStyle = PALETTE.celadon;
      ctx.beginPath();
      ctx.arc(lx + 5, y - 4.5, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.ink;
      ctx.fillText(fitLine(ctx, effectiveTitles[i], cw - 18), lx + 16, y);
      y += 22;
    }
  } else {
    ctx.fillStyle = PALETTE.muted;
    ctx.font = "400 13px " + FONT_SANS;
    ctx.fillText("下次感到紧绷时，挑一张 1 到 3 分钟短卡试一试。", lx, y);
    y += 24;
  }

  // Warm closing quote box anchored cleanly above footer with zero collision
  const footY = sy + sh - 46;
  const quoteH = 54;
  const maxQuoteY = footY - 18 - quoteH;
  const idealQuoteY = sy + sh - 130;
  const quoteY = Math.min(maxQuoteY, Math.max(y + 10, idealQuoteY));
  ctx.fillStyle = PALETTE.warmBg;
  roundedRectPath(ctx, lx, quoteY, cw, quoteH, 10);
  ctx.fill();
  ctx.strokeStyle = PALETTE.warmBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = PALETTE.ink;
  ctx.font = "600 15px " + FONT_SERIF;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("“" + CLOSING_QUOTE + "”", lx + cw / 2, quoteY + quoteH / 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Privacy & clinical boundary footer
  ctx.fillStyle = PALETTE.muted;
  ctx.font = "400 11px " + FONT_SANS;
  ctx.fillText("仅含公开标签与次数汇总，不含日记原文或个人身份信息。", lx, footY);
  ctx.fillText("非医疗诊断工具，遇紧急危险请拨打 12356 / 120 / 110 / 12338。", lx, footY + 17);

  return true;
}

module.exports = {
  drawInkScrollKeepsake,
  CLOSING_QUOTE,
};
