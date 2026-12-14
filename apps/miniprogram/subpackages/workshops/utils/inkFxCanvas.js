// Author: Antigravity | Date: 2026-12-12 | Updated: 2026-12-15 | Tool created by Antigravity
// 微信小程序工坊分包 Canvas 2D 宣纸墨韵与青瓷微光渲染引擎（零外部依赖，纯 CommonJS）。
// 临床安全红线：当 quietSafety 为真、tension >= 8 或 reducedMotion 为真时，立即清空画布并停止动画帧。

const DEFAULT_INK_PALETTE = Object.freeze({
  paper: "#F6F4EF",
  surface: "#FFFDF9",
  ink: "#173C43",
  inkSoft: "#31545A",
  muted: "#536E73",
  celadon: "#23666E",
  celadonDeep: "#195159",
  celadonLight: "#4E8C8E",
  celadonSoft: "#E2F0ED",
  warmGold: "#C28E5B",
  warmInk: "#7A4A14",
  vermilion: "#8A2F2A",
  dangerSoft: "#FBEDEA",
  line: "#E7E1D6",
  borderStrong: "#D5CDC0",
});

function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutCubic(t) {
  const inv = 1 - clamp(t, 0, 1);
  return 1 - inv * inv * inv;
}

function resolvePalette(override) {
  if (!override || typeof override !== "object") {
    return DEFAULT_INK_PALETTE;
  }
  return Object.assign({}, DEFAULT_INK_PALETTE, override);
}

function parseHexToRgb(hex) {
  const raw = String(hex || "").trim();
  const clean = raw.charAt(0) === "#" ? raw.slice(1) : raw;
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [35, 102, 110];
}

function colorWithAlpha(hexColor, alpha) {
  const rgb = parseHexToRgb(hexColor);
  const a = clamp(alpha, 0, 1);
  return "rgba(" + rgb[0] + ", " + rgb[1] + ", " + rgb[2] + ", " + a.toFixed(3) + ")";
}

function mixHexColor(hexA, hexB, t) {
  const p = clamp(t, 0, 1);
  const a = parseHexToRgb(hexA);
  const b = parseHexToRgb(hexB);
  const r = Math.round(lerp(a[0], b[0], p));
  const g = Math.round(lerp(a[1], b[1], p));
  const bl = Math.round(lerp(a[2], b[2], p));
  return "rgb(" + r + ", " + g + ", " + bl + ")";
}

function safeNow() {
  return Date.now();
}

function safeSave(ctx) {
  if (ctx && typeof ctx.save === "function") ctx.save();
}

function safeRestore(ctx) {
  if (ctx && typeof ctx.restore === "function") ctx.restore();
}

function shouldSuppressFx(state) {
  if (!state || typeof state !== "object") return false;
  if (state.quietSafety === true || state.reducedMotion === true) {
    return true;
  }
  const rawTension = state.tension;
  let numericTension = NaN;
  if (typeof rawTension === "number") {
    numericTension = rawTension;
  } else if (typeof rawTension === "string" && rawTension.trim() !== "") {
    numericTension = Number(rawTension);
  }
  return Number.isFinite(numericTension) && numericTension >= 8;
}

function drawRadialDot(ctx, x, y, radius, hexColor, alpha) {
  if (alpha <= 0.004 || radius <= 0.2) return;
  if (typeof ctx.createRadialGradient === "function") {
    const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
    grad.addColorStop(0, colorWithAlpha(hexColor, alpha));
    grad.addColorStop(0.5, colorWithAlpha(hexColor, alpha * 0.4));
    grad.addColorStop(1, colorWithAlpha(hexColor, 0));
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = colorWithAlpha(hexColor, alpha * 0.65);
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function renderInkBloom(ctx, width, height, opts) {
  if (!ctx || width <= 0 || height <= 0) return false;
  const options = opts && typeof opts === "object" ? opts : {};
  const shouldClear = options.clear !== false;

  if (shouldSuppressFx(options)) {
    if (shouldClear) ctx.clearRect(0, 0, width, height);
    return false;
  }

  const palette = resolvePalette(options.palette);
  const kind = options.kind || "ink-bloom";
  const progress = clamp(options.progress !== undefined ? options.progress : 0.42, 0, 1);
  const seed = Number.isFinite(Number(options.seed)) ? Number(options.seed) : 1;
  const origin = options.origin || {};
  const cx = clamp(origin.x !== undefined ? origin.x : 0.5, 0.05, 0.95) * width;
  const cy = clamp(origin.y !== undefined ? origin.y : 0.5, 0.05, 0.95) * height;

  if (shouldClear) {
    ctx.clearRect(0, 0, width, height);
  }
  if (progress <= 0 || progress >= 1) {
    return true;
  }

  const minSide = Math.min(width, height);
  const scaleFactor = clamp(minSide / 180, 0.65, 1.35);

  // 底层宣纸墨晕或印章落墨环
  if (progress < 0.84) {
    const ringT = clamp(progress / 0.84, 0, 1);
    const ringEase = easeOutCubic(ringT);
    const ringFade = ringT < 0.2 ? ringT / 0.2 : 1 - (ringT - 0.2) / 0.8;
    const ringRadius = (10 + ringEase * (kind === "warm-seal" ? 36 : 58)) * scaleFactor;
    const ringColor =
      kind === "warm-seal"
        ? palette.vermilion
        : kind === "celadon-spark"
          ? palette.celadonLight
          : kind === "mist-clear"
            ? palette.celadon
            : palette.ink;

    if (kind === "warm-seal") {
      safeSave(ctx);
      ctx.strokeStyle = colorWithAlpha(ringColor, 0.22 * ringFade);
      ctx.lineWidth = Math.max(1, 2 - ringEase);
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadius * 0.72, 0, Math.PI * 2);
      ctx.stroke();
      safeRestore(ctx);
    } else {
      drawRadialDot(ctx, cx, cy, ringRadius, ringColor, 0.13 * ringFade);
    }
  }

  const count =
    kind === "mist-clear" ? 24 : kind === "celadon-spark" ? 22 : kind === "warm-seal" ? 18 : 20;

  for (let i = 0; i < count; i += 1) {
    const idx = i + seed * 11;
    const golden = ((idx + 1) * 0.6180339887) % 1;
    const spread = ((idx * 0.371 + 0.17) % 1);
    const delay = (i % 5) * 0.04;
    const life = 1 - delay - 0.04;
    if (progress <= delay || progress >= delay + life) continue;

    const p = (progress - delay) / life;
    const eased = easeOutCubic(p);
    const fadeIn = p < 0.16 ? p / 0.16 : 1;
    const fadeOut = p > 0.22 ? 1 - (p - 0.22) / 0.78 : 1;

    let angle = golden * Math.PI * 2;
    let dist = (22 + spread * 42) * scaleFactor;
    let lift = -(8 + (i % 5) * 3.8) * scaleFactor;
    let driftX = 0;
    let radius = (1.6 + (i % 4) * 0.62) * scaleFactor;
    let maxAlpha = 0.26 + (i % 4) * 0.055;
    let tone = i % 5 === 0 ? palette.warmGold : i % 2 === 0 ? palette.ink : palette.celadon;
    let withHalo = i % 2 === 0;

    if (kind === "celadon-spark") {
      angle = -Math.PI / 2 + (golden - 0.5) * Math.PI * 1.1;
      lift = -(14 + (i % 5) * 4.6) * scaleFactor;
      radius = (1.35 + (i % 4) * 0.5) * scaleFactor;
      maxAlpha = 0.3 + (i % 4) * 0.06;
      tone = i % 4 === 0 ? palette.warmGold : i % 2 === 0 ? palette.celadonLight : palette.celadon;
      withHalo = true;
    } else if (kind === "warm-seal") {
      dist = (14 + spread * 28) * scaleFactor;
      lift = -(3 + (i % 4) * 2.4) * scaleFactor;
      tone = i % 3 === 0 ? palette.vermilion : i % 3 === 1 ? palette.warmGold : palette.ink;
      withHalo = i % 3 === 1;
    } else if (kind === "mist-clear") {
      const side = i % 2 === 0 ? 1 : -1;
      angle = side > 0 ? (golden - 0.5) * 0.85 : Math.PI + (golden - 0.5) * 0.85;
      dist = (32 + spread * 46) * scaleFactor;
      driftX = side * (14 + spread * 20) * scaleFactor;
      tone = i % 5 === 0 ? palette.warmGold : i % 2 === 0 ? palette.celadonLight : palette.ink;
      withHalo = true;
    }

    const alpha = clamp(maxAlpha * fadeIn * fadeOut, 0, 1);
    const sway = Math.sin(p * Math.PI * 2.2 + golden * 8) * (2.4 + (i % 3) * 1.1) * p;
    const px = cx + Math.cos(angle) * dist * eased + driftX * eased + sway;
    const py = cy + Math.sin(angle) * dist * eased + lift * p;
    const dotR = radius * (0.85 + p * 0.6);

    if (withHalo) {
      drawRadialDot(ctx, px, py, dotR * 2.1, tone, alpha);
    } else {
      ctx.fillStyle = colorWithAlpha(tone, alpha);
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return true;
}

function drawWaveStroke(ctx, width, height, calm, phase, echoLayer, strokeColor, lineWidth) {
  const p = clamp(calm, 0, 1);
  const tense = 1 - p;
  const midY = height / 2;
  const maxAmp = Math.max(5, height * 0.34);
  const amp = lerp(maxAmp * 0.9, maxAmp * 0.36, p) * (echoLayer ? 0.68 : 1);
  const primaryCycles = lerp(5.2, 1.35, p);
  const ragged = tense * tense;
  const padX = Math.max(8, width * 0.04);
  const span = Math.max(1, width - padX * 2);
  const steps = 64;
  const offset = echoLayer ? 1.15 : 0;

  safeSave(ctx);
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const u = i / steps;
    const x = padX + u * span;
    const envelope = Math.pow(Math.sin(Math.PI * u), 0.72);
    const base = Math.sin(u * Math.PI * 2 * primaryCycles - phase + offset);
    const jagA = 0.42 * ragged * Math.sin(u * Math.PI * 2 * 11.4 - phase * 1.85 + offset);
    const jagB = 0.18 * ragged * Math.sin(u * Math.PI * 2 * 19.1 + phase * 2.4 - offset);
    const y = midY + (base + jagA + jagB) * amp * envelope;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
  safeRestore(ctx);
}

function renderWaveCalm(ctx, width, height, progress, opts) {
  if (!ctx || width <= 0 || height <= 0) return false;
  const options = opts && typeof opts === "object" ? opts : {};
  const palette = resolvePalette(options.palette);
  const shouldClear = options.clear !== false;
  const midY = height / 2;
  const padX = Math.max(8, width * 0.04);

  if (shouldClear) {
    ctx.clearRect(0, 0, width, height);
  }

  // 静音锁或高张力 (>= 8) 时，仅绘制极简静止基线
  if (shouldSuppressFx(options)) {
    safeSave(ctx);
    ctx.strokeStyle = palette.borderStrong;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padX, midY);
    ctx.lineTo(width - padX, midY);
    ctx.stroke();
    safeRestore(ctx);
    return false;
  }

  const calm = clamp(progress, 0, 1);
  const phase = Number.isFinite(Number(options.phase)) ? Number(options.phase) : 0;

  // 淡宣纸基线
  safeSave(ctx);
  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, midY);
  ctx.lineTo(width - padX, midY);
  ctx.stroke();
  safeRestore(ctx);

  // 青瓷柔和回声波
  drawWaveStroke(
    ctx,
    width,
    height,
    calm,
    phase,
    true,
    colorWithAlpha(palette.celadonLight, lerp(0.18, 0.34, calm)),
    1.3,
  );

  // 主墨韵波纹：暖赭 -> 青瓷
  const primaryColor = mixHexColor(palette.warmInk, palette.celadon, calm);
  drawWaveStroke(ctx, width, height, calm, phase, false, primaryColor, 2);

  return true;
}

function drawRoundRectPath(ctx, x, y, w, h, r) {
  const rd = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rd, y);
  ctx.lineTo(x + w - rd, y);
  if (typeof ctx.quadraticCurveTo === "function") {
    ctx.quadraticCurveTo(x + w, y, x + w, y + rd);
    ctx.lineTo(x + w, y + h - rd);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rd, y + h);
    ctx.lineTo(x + rd, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rd);
    ctx.lineTo(x, y + rd);
    ctx.quadraticCurveTo(x, y, x + rd, y);
  } else {
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function renderSealStamp(ctx, width, height, label, opts) {
  if (!ctx || width <= 0 || height <= 0) return false;
  const options = opts && typeof opts === "object" ? opts : {};
  const palette = resolvePalette(options.palette);
  const shouldClear = options.clear !== false;
  const text = String(label || "").trim();
  const sublabel = String(options.sublabel || "").trim();

  if (shouldClear) {
    ctx.clearRect(0, 0, width, height);
  }
  if (!text) return false;

  const cx = width / 2;
  const cy = height / 2;

  // 静音锁或高张力态：纯朴无倾斜无装饰文本标记
  if (shouldSuppressFx(options)) {
    if (options.clearOnlyOnQuiet) return false;
    safeSave(ctx);
    ctx.fillStyle = palette.inkSoft;
    ctx.font = "500 13px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const plainText = sublabel ? text + " " + sublabel : text;
    ctx.fillText(plainText, cx, cy);
    safeRestore(ctx);
    return false;
  }

  const tone = options.tone || "celadon";
  const progress = clamp(options.progress !== undefined ? options.progress : 1, 0, 1);
  const eased = easeOutCubic(progress);
  const scale = lerp(1.08, 1, eased);
  const alpha = clamp(eased * 1.15, 0, 1);

  const toneStyle =
    tone === "vermilion"
      ? { stroke: palette.vermilion, fill: palette.dangerSoft, text: palette.vermilion }
      : tone === "ink"
        ? { stroke: palette.ink, fill: palette.surface, text: palette.ink }
        : { stroke: palette.celadon, fill: palette.celadonSoft, text: palette.celadonDeep };

  const display = sublabel ? text + " " + sublabel : text;
  safeSave(ctx);
  ctx.globalAlpha = alpha;
  if (typeof ctx.translate === "function") ctx.translate(cx, cy);
  if (typeof ctx.rotate === "function") ctx.rotate((-1.5 * Math.PI) / 180);
  if (typeof ctx.scale === "function") ctx.scale(scale, scale);

  ctx.font = "600 13px serif";
  const measured =
    typeof ctx.measureText === "function" ? ctx.measureText(display).width : display.length * 13;
  const boxW = Math.min(width - 12, Math.max(68, measured + 28));
  const boxH = Math.min(height - 8, 34);
  const x = -boxW / 2;
  const y = -boxH / 2;

  drawRoundRectPath(ctx, x, y, boxW, boxH, 6);
  ctx.fillStyle = toneStyle.fill;
  ctx.fill();
  ctx.strokeStyle = toneStyle.stroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawRoundRectPath(ctx, x + 3, y + 3, boxW - 6, boxH - 6, 4);
  ctx.strokeStyle = colorWithAlpha(toneStyle.stroke, 0.45);
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = toneStyle.text;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(display, 0, 0.5);
  safeRestore(ctx);

  return true;
}

function createInkFxController(config) {
  const init = config && typeof config === "object" ? config : {};
  let quietSafety = Boolean(init.quietSafety);
  let tension = init.tension !== undefined ? init.tension : null;
  let reducedMotion = Boolean(init.reducedMotion);
  let canvasNode = init.canvas || null;
  let ctx = init.ctx || null;
  let width = Number(init.width) || 0;
  let height = Number(init.height) || 0;
  let palette = resolvePalette(init.palette);

  let rafHandle = null;
  let timerHandle = null;
  let activeRunId = 0;
  let destroyed = false;
  let seedCounter = 1;

  function isSuppressed() {
    return shouldSuppressFx({ quietSafety, tension, reducedMotion });
  }

  function clearCanvas() {
    if (ctx && width > 0 && height > 0) {
      ctx.clearRect(0, 0, width, height);
    }
  }

  function cancelScheduledFrame() {
    if (rafHandle !== null) {
      if (canvasNode && typeof canvasNode.cancelAnimationFrame === "function") {
        canvasNode.cancelAnimationFrame(rafHandle);
      }
      rafHandle = null;
    }
    if (timerHandle !== null) {
      clearTimeout(timerHandle);
      timerHandle = null;
    }
  }

  function scheduleNextFrame(callback) {
    if (destroyed) return;
    if (canvasNode && typeof canvasNode.requestAnimationFrame === "function") {
      rafHandle = canvasNode.requestAnimationFrame(function onRaf() {
        rafHandle = null;
        callback();
      });
      return;
    }
    timerHandle = setTimeout(function onTimer() {
      timerHandle = null;
      callback();
    }, 16);
  }

  function stop(shouldClear) {
    activeRunId += 1;
    cancelScheduledFrame();
    if (shouldClear) {
      clearCanvas();
    }
  }

  function attachCanvas(nextCanvas, nextCtx, nextWidth, nextHeight, dpr) {
    if (destroyed) return;
    canvasNode = nextCanvas || null;
    ctx = nextCtx || null;
    width = Number(nextWidth) || 0;
    height = Number(nextHeight) || 0;
    if (ctx && dpr !== undefined && typeof ctx.setTransform === "function") {
      const safeDpr = clamp(dpr, 1, 2);
      ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
    }
    if (isSuppressed()) {
      stop(true);
    }
  }

  function setSafetyState(patch) {
    if (destroyed || !patch || typeof patch !== "object") return isSuppressed();
    if (Object.prototype.hasOwnProperty.call(patch, "quietSafety")) {
      quietSafety = Boolean(patch.quietSafety);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "tension")) {
      tension = patch.tension;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "reducedMotion")) {
      reducedMotion = Boolean(patch.reducedMotion);
    }
    if (isSuppressed()) {
      stop(true);
    }
    return isSuppressed();
  }

  function playInkBloom(opts) {
    if (destroyed || !ctx || width <= 0 || height <= 0) return false;
    const options = opts && typeof opts === "object" ? opts : {};
    const mergedSafety = {
      quietSafety: options.quietSafety !== undefined ? options.quietSafety : quietSafety,
      tension: options.tension !== undefined ? options.tension : tension,
      reducedMotion: options.reducedMotion !== undefined ? options.reducedMotion : reducedMotion,
    };

    if (shouldSuppressFx(mergedSafety)) {
      stop(true);
      return false;
    }

    stop(false);
    const runId = activeRunId;
    const durationMs = clamp(options.durationMs !== undefined ? options.durationMs : 1080, 320, 2200);
    const startAt = safeNow();
    seedCounter += 1;
    const seed = options.seed !== undefined ? options.seed : seedCounter;
    const framePalette = resolvePalette(options.palette || palette);

    function step() {
      if (destroyed || runId !== activeRunId) return;
      if (isSuppressed()) {
        stop(true);
        return;
      }
      const elapsed = safeNow() - startAt;
      const p = clamp(elapsed / durationMs, 0, 1);
      renderInkBloom(ctx, width, height, {
        kind: options.kind || "ink-bloom",
        origin: options.origin,
        progress: p,
        seed,
        palette: framePalette,
        clear: true,
      });
      if (p < 1) {
        scheduleNextFrame(step);
      } else {
        clearCanvas();
        if (typeof options.onComplete === "function") {
          options.onComplete();
        }
      }
    }

    scheduleNextFrame(step);
    return true;
  }

  function playWaveCalm(targetProgress, opts) {
    if (destroyed || !ctx || width <= 0 || height <= 0) return false;
    const options = opts && typeof opts === "object" ? opts : {};
    const framePalette = resolvePalette(options.palette || palette);
    const mergedSafety = {
      quietSafety: options.quietSafety !== undefined ? options.quietSafety : quietSafety,
      tension: options.tension !== undefined ? options.tension : tension,
      reducedMotion: options.reducedMotion !== undefined ? options.reducedMotion : reducedMotion,
    };

    stop(false);
    if (shouldSuppressFx(mergedSafety) || options.static === true) {
      return renderWaveCalm(ctx, width, height, targetProgress, {
        palette: framePalette,
        phase: options.phase || 0,
        quietSafety: mergedSafety.quietSafety,
        tension: mergedSafety.tension,
        reducedMotion: mergedSafety.reducedMotion,
      });
    }

    const runId = activeRunId;
    const durationMs = clamp(options.durationMs !== undefined ? options.durationMs : 1800, 300, 6000);
    const calm = clamp(targetProgress, 0, 1);
    const startAt = safeNow();
    let phase = Number.isFinite(Number(options.phase)) ? Number(options.phase) : 0;
    let lastAt = startAt;

    function step() {
      if (destroyed || runId !== activeRunId) return;
      if (isSuppressed()) {
        stop(false);
        renderWaveCalm(ctx, width, height, calm, {
          palette: framePalette,
          quietSafety: true,
        });
        return;
      }
      const now = safeNow();
      const dt = Math.min(0.064, Math.max(0, (now - lastAt) / 1000));
      lastAt = now;
      phase += dt * lerp(2.4, 0.58, calm);

      renderWaveCalm(ctx, width, height, calm, {
        palette: framePalette,
        phase,
      });

      if (now - startAt < durationMs) {
        scheduleNextFrame(step);
      }
    }

    scheduleNextFrame(step);
    return true;
  }

  function playSealStamp(label, opts) {
    if (destroyed || !ctx || width <= 0 || height <= 0) return false;
    const options = opts && typeof opts === "object" ? opts : {};
    const framePalette = resolvePalette(options.palette || palette);
    const mergedSafety = {
      quietSafety: options.quietSafety !== undefined ? options.quietSafety : quietSafety,
      tension: options.tension !== undefined ? options.tension : tension,
      reducedMotion: options.reducedMotion !== undefined ? options.reducedMotion : reducedMotion,
    };

    stop(false);
    if (shouldSuppressFx(mergedSafety)) {
      return renderSealStamp(ctx, width, height, label, {
        sublabel: options.sublabel,
        tone: options.tone,
        palette: framePalette,
        quietSafety: mergedSafety.quietSafety,
        tension: mergedSafety.tension,
        reducedMotion: mergedSafety.reducedMotion,
        clearOnlyOnQuiet: options.clearOnlyOnQuiet,
      });
    }

    const runId = activeRunId;
    const durationMs = clamp(options.durationMs !== undefined ? options.durationMs : 260, 120, 600);
    const startAt = safeNow();

    function step() {
      if (destroyed || runId !== activeRunId) return;
      if (isSuppressed()) {
        stop(false);
        renderSealStamp(ctx, width, height, label, {
          sublabel: options.sublabel,
          tone: options.tone,
          palette: framePalette,
          quietSafety: true,
        });
        return;
      }
      const p = clamp((safeNow() - startAt) / durationMs, 0, 1);
      renderSealStamp(ctx, width, height, label, {
        sublabel: options.sublabel,
        tone: options.tone,
        progress: p,
        palette: framePalette,
        clear: true,
      });
      if (p < 1) {
        scheduleNextFrame(step);
      } else if (typeof options.onComplete === "function") {
        options.onComplete();
      }
    }

    scheduleNextFrame(step);
    return true;
  }

  function destroy() {
    if (destroyed) return;
    stop(true);
    destroyed = true;
    canvasNode = null;
    ctx = null;
  }

  return {
    attachCanvas,
    setSafetyState,
    isSuppressed,
    playInkBloom,
    playWaveCalm,
    playSealStamp,
    stop,
    destroy,
  };
}

module.exports = {
  DEFAULT_INK_PALETTE,
  shouldSuppressFx,
  renderInkBloom,
  renderWaveCalm,
  renderSealStamp,
  createInkFxController,
};
