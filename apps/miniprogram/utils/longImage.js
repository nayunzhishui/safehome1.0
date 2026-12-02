// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 手账画报长图 Canvas 2D 导出工具（全端清零 Canvas 1.0 · DEF-05）。
function wrapText(text, maxChars = 24) {
  const value = String(text || "").trim();
  if (!value) return [];
  const lines = [];
  value.split("\n").forEach((paragraph) => {
    const clean = paragraph.trim();
    if (!clean) return;
    for (let index = 0; index < clean.length; index += maxChars) {
      lines.push(clean.slice(index, index + maxChars));
    }
  });
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function drawEavesAndSproutArt(ctx, rightX, topY) {
  ctx.save();
  ctx.fillStyle = "#E2F0ED";
  ctx.beginPath();
  ctx.arc(rightX - 38, topY + 34, 30, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#F7E8D4";
  ctx.beginPath();
  ctx.arc(rightX - 18, topY + 20, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#23666E";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(rightX - 86, topY + 26);
  ctx.quadraticCurveTo(rightX - 42, topY + 4, rightX + 2, topY + 24);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(rightX - 38, topY + 56);
  ctx.quadraticCurveTo(rightX - 38, topY + 38, rightX - 36, topY + 26);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(rightX - 37, topY + 38);
  ctx.quadraticCurveTo(rightX - 56, topY + 32, rightX - 52, topY + 22);
  ctx.quadraticCurveTo(rightX - 38, topY + 24, rightX - 37, topY + 38);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(rightX - 36, topY + 33);
  ctx.quadraticCurveTo(rightX - 20, topY + 25, rightX - 22, topY + 16);
  ctx.quadraticCurveTo(rightX - 35, topY + 19, rightX - 36, topY + 33);
  ctx.stroke();

  ctx.restore();
}

function classifyBlockKind(block = {}, index = 0) {
  if (block.kind) return block.kind;
  const title = String(block.title || "");
  if (/研究|依据|数据|来源|边界/.test(title)) return "note";
  if (/下一步|练习|先试|行动/.test(title)) return "practice";
  if (index === 0) return "quote";
  return "body";
}

function estimateLongImageHeight(blocks = [], minHeight = 980, title = "") {
  const titleLines = Math.max(1, wrapText(title, 15).length);
  const blockHeight = (blocks || []).reduce((sum, block, index) => {
    const lines = (block && block.lines) || [];
    if (!lines.length) return sum;
    const kind = classifyBlockKind(block, index);
    const pad = kind === "practice" || kind === "note" ? 84 : 62;
    return sum + pad + lines.length * 38;
  }, 0);
  const raw = 290 + titleLines * 46 + blockHeight + 110;
  return Math.min(3900, Math.max(minHeight, raw));
}

function exportCanvas2DToPreview({ canvas, height, previewOnSuccess = true, onSuccess, onFail }) {
  try {
    wx.canvasToTempFilePath({
      canvas,
      width: 640,
      height,
      destWidth: 1280,
      destHeight: height * 2,
      fileType: "png",
      quality: 1,
      success: ({ tempFilePath }) => {
        if (typeof onSuccess === "function") onSuccess(tempFilePath);
        if (previewOnSuccess && typeof wx.previewImage === "function") {
          wx.previewImage({
            current: tempFilePath,
            urls: [tempFilePath],
            fail: () => {
              if (typeof wx.showToast === "function") {
                wx.showToast({ title: "图片预览未能打开，请稍后再试", icon: "none" });
              }
            },
          });
        }
      },
      fail: (error) => {
        if (typeof onFail === "function") onFail(error);
        else wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" });
      },
    });
  } catch (error) {
    if (typeof onFail === "function") onFail(error);
    else if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
      wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" });
    }
  }
}

function resolveCanvas2D(context, canvasId, onReady, onFail) {
  if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") {
    if (typeof onFail === "function") onFail(new Error("canvas2d_unavailable"));
    return;
  }
  const query = context && typeof wx.createSelectorQuery().in === "function"
    ? wx.createSelectorQuery().in(context)
    : wx.createSelectorQuery();
  query
    .select(`#${canvasId}`)
    .fields({ node: true, size: true })
    .exec((res) => {
      const entry = res && res[0];
      if (!entry || !entry.node) {
        if (typeof onFail === "function") onFail(new Error(`canvas_node_not_found:${canvasId}`));
        return;
      }
      onReady(entry.node);
    });
}

function drawAndExportLongImage({
  context,
  canvasId = "reportShareCanvas",
  headerKicker = "心安处 · 手账摘录",
  title = "我的记录长图",
  subtitle = "",
  blocks = [],
  footnote = "心安处 · 家庭情绪观察与练习手账，非医学诊断",
  minHeight = 980,
  previewOnSuccess = true,
  onHeight,
  onSuccess,
  onFail,
}) {
  const height = estimateLongImageHeight(blocks, minHeight, title);
  const render = () => {
    resolveCanvas2D(context, canvasId, (canvas) => {
      try {
        const dpr = 2;
        canvas.width = 640 * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          if (typeof onFail === "function") onFail(new Error("canvas2d_context_unavailable"));
          return;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. 米纸肌理外底与内页素笺
      ctx.fillStyle = "#F6F4EF";
      ctx.fillRect(0, 0, 640, height);

      ctx.strokeStyle = "rgba(231, 225, 214, 0.35)";
      ctx.lineWidth = 1;
      for (let gy = 48; gy < height - 48; gy += 36) {
        ctx.beginPath();
        ctx.moveTo(32, gy);
        ctx.lineTo(608, gy);
        ctx.stroke();
      }

      drawRoundedRect(ctx, 28, 28, 584, height - 56, 20);
      ctx.fillStyle = "#FFFDF9";
      ctx.fill();
      ctx.strokeStyle = "#E7E1D6";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 2. 顶部竹节页眉与一笔画屋檐新芽
      ctx.fillStyle = "#23666E";
      ctx.fillRect(60, 66, 18, 3);
      ctx.beginPath();
      ctx.arc(84, 67.5, 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#23666E";
      ctx.font = "18px sans-serif";
      ctx.fillText(headerKicker, 94, 73);

      drawEavesAndSproutArt(ctx, 576, 52);

      // 3. 衬线大标题
      const titleLines = wrapText(title, 15);
      let y = 122;
      ctx.fillStyle = "#173C43";
      ctx.font = '500 30px "Noto Serif SC", "Source Han Serif SC", "Songti SC", serif';
      titleLines.forEach((line) => {
        ctx.fillText(line, 60, y);
        y += 44;
      });

      if (subtitle) {
        ctx.fillStyle = "#536E73";
        ctx.font = "18px sans-serif";
        const subLines = wrapText(subtitle, 28);
        subLines.slice(0, 2).forEach((line) => {
          ctx.fillText(line, 60, y - 4);
          y += 28;
        });
      }

      y += 8;
      ctx.strokeStyle = "#E7E1D6";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(60, y);
      ctx.lineTo(580, y);
      ctx.stroke();
      ctx.fillStyle = "#23666E";
      ctx.fillRect(60, y - 1.5, 36, 3);

      y += 42;

      // 4. 正文分段
      blocks.forEach((block, index) => {
        const lines = (block && block.lines) || [];
        if (!lines.length || y > height - 110) return;
        const kind = classifyBlockKind(block, index);

        if (kind === "quote") {
          if (block.title) {
            ctx.fillStyle = "#23666E";
            ctx.font = "18px sans-serif";
            ctx.fillText(block.title, 60, y);
            y += 32;
          }
          const barTop = y - 18;
          const barHeight = lines.length * 36 + 8;
          ctx.fillStyle = "#23666E";
          ctx.fillRect(60, barTop, 4, barHeight);

          ctx.fillStyle = "#173C43";
          ctx.font = "20px sans-serif";
          lines.forEach((line) => {
            if (y <= height - 96) ctx.fillText(line, 78, y);
            y += 36;
          });
          y += 28;
          return;
        }

        if (kind === "note") {
          const boxTop = y - 16;
          const boxHeight = lines.length * 32 + 54;
          drawRoundedRect(ctx, 60, boxTop, 520, boxHeight, 12);
          ctx.fillStyle = "#F6F4EF";
          ctx.fill();

          ctx.strokeStyle = "#6D9294";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(80, boxTop + 22);
          ctx.lineTo(104, boxTop + 22);
          ctx.stroke();
          ctx.fillStyle = "#23666E";
          ctx.beginPath();
          ctx.arc(80, boxTop + 22, 2.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#536E73";
          ctx.font = "17px sans-serif";
          ctx.fillText(block.title || "研究与数据注记", 114, boxTop + 28);

          let ny = boxTop + 60;
          ctx.fillStyle = "#536E73";
          ctx.font = "18px sans-serif";
          lines.forEach((line) => {
            if (ny <= height - 90) ctx.fillText(line, 80, ny);
            ny += 32;
          });
          y = boxTop + boxHeight + 28;
          return;
        }

        if (kind === "practice") {
          const boxTop = y - 16;
          const boxHeight = lines.length * 34 + 56;
          drawRoundedRect(ctx, 60, boxTop, 520, boxHeight, 14);
          ctx.fillStyle = "#E2F0ED";
          ctx.fill();

          ctx.fillStyle = "#23666E";
          ctx.font = "18px sans-serif";
          ctx.fillText(block.title || "回家可以试的一小步", 82, boxTop + 30);

          let py = boxTop + 64;
          ctx.fillStyle = "#173C43";
          ctx.font = "19px sans-serif";
          lines.forEach((line) => {
            if (py <= height - 90) ctx.fillText(line, 82, py);
            py += 34;
          });
          y = boxTop + boxHeight + 28;
          return;
        }

        if (block.title) {
          ctx.fillStyle = "#23666E";
          ctx.font = "19px sans-serif";
          ctx.fillText(block.title, 60, y);
          y += 34;
        }
        ctx.fillStyle = "#173C43";
        ctx.font = "20px sans-serif";
        lines.forEach((line) => {
          if (y <= height - 96) ctx.fillText(line, 60, y);
          y += 36;
        });
        y += 24;
      });

      // 5. 底部素雅页脚
      const footerY = height - 58;
      ctx.strokeStyle = "#E7E1D6";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(60, footerY - 22);
      ctx.lineTo(580, footerY - 22);
      ctx.stroke();

      if (footnote) {
        ctx.fillStyle = "#536E73";
        ctx.font = "16px sans-serif";
        ctx.fillText(footnote, 60, footerY);
      }

        setTimeout(() => exportCanvas2DToPreview({
          canvas,
          height,
          previewOnSuccess,
          onSuccess,
          onFail,
        }), 80);
      } catch (error) {
        if (typeof onFail === "function") onFail(error);
        else if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" });
        }
      }
    }, onFail);
  };

  if (typeof onHeight === "function") {
    onHeight(height, render);
  } else {
    render();
  }
  return height;
}

module.exports = { wrapText, estimateLongImageHeight, drawAndExportLongImage };
