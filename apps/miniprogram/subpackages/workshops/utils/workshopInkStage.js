// Author: Antigravity | Date: 2026-12-12 | Updated: 2026-12-15 | Tool created by Antigravity
// 独立工坊分包公共水墨动效舞台与五路静音安全锁控制器（供全部 10 套工坊复用，零外部依赖）。

const inkFx = require("./inkFxCanvas");

const ALLOWED_INK_FX_KINDS = Object.freeze([
  "ink-bloom",
  "celadon-spark",
  "warm-seal",
  "mist-clear",
]);

const DK09_CRISIS_HOTLINES = Object.freeze([
  { number: "12356", label: "全国统一心理援助热线", note: "24 小时专业倾听与情绪支持" },
  { number: "120", label: "急救医疗热线", note: "遇到身体或生命紧急情况时拨打" },
  { number: "110", label: "紧急报警求助", note: "遇到人身安全威胁或紧急风险时拨打" },
  { number: "12338", label: "全国妇女维权与家庭支持热线", note: "家庭冲突、情绪困境与权益保护求助" },
]);

function parseFiniteTemp(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "boolean") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function getSafeDpr() {
  try {
    if (typeof wx !== "undefined") {
      const info = (typeof wx.getWindowInfo === "function" && wx.getWindowInfo())
        || (typeof wx.getSystemInfoSync === "function" && wx.getSystemInfoSync());
      if (info && Number(info.pixelRatio) > 0) {
        return Math.max(1, Math.min(2, Number(info.pixelRatio)));
      }
    }
  } catch (e) {}
  return 2;
}

function detectReducedMotion() {
  try {
    if (typeof wx !== "undefined" && typeof wx.getStorageSync === "function") {
      const pref = wx.getStorageSync("safehome:reducedMotion");
      if (pref === true || pref === "1" || pref === "true") return true;
    }
  } catch (e) {}
  try {
    if (typeof wx !== "undefined" && typeof wx.getAppBaseInfo === "function") {
      const base = wx.getAppBaseInfo();
      if (base && (base.reduceMotion === true || base.reducedMotion === true)) return true;
    }
  } catch (e) {}
  return false;
}

function isSafetyStateLocked(safetyState) {
  try {
    if (safetyState && typeof safetyState.isCommerceSuppressed === "function") {
      return Boolean(safetyState.isCommerceSuppressed());
    }
  } catch (e) {}
  return false;
}

function evaluateQuietSafetyLock({ data = {}, safetyState = null, reducedMotion = false } = {}) {
  const upT = parseFiniteTemp(data.upTemp);
  const cmpT = parseFiniteTemp(data.compareTemp);
  const repT = parseFiniteTemp(data.repairTemp);

  const upHigh = upT !== null && upT >= 8;
  const compareHigh = cmpT !== null && cmpT >= 8;
  const repairHigh = repT !== null && repT >= 8;
  const highTension = upHigh || compareHigh || repairHigh;
  const liveCrisis = isSafetyStateLocked(safetyState) || data.instantFeedbackMode === "crisis";
  const reduced = Boolean(reducedMotion || data.reducedMotion);
  const maxTension = Math.max(upT || 0, cmpT || 0, repT || 0);

  let reason = "";
  if (liveCrisis) reason = "live_safety_lock";
  else if (upHigh) reason = "up_temp_high";
  else if (compareHigh) reason = "compare_temp_high";
  else if (repairHigh) reason = "repair_temp_high";
  else if (reduced) reason = "reduced_motion";

  return {
    locked: Boolean(highTension || liveCrisis || reduced),
    highTension,
    upHigh,
    upCrisisLocked: Boolean(upHigh || liveCrisis),
    liveCrisis,
    reducedMotion: reduced,
    maxTension,
    reason,
  };
}

function normalizeFxKind(rawKind) {
  const k = String(rawKind || "ink-bloom").trim();
  return ALLOWED_INK_FX_KINDS.includes(k) ? k : "ink-bloom";
}

function normalizeOrigin(rawOrigin) {
  if (!rawOrigin || typeof rawOrigin !== "object") {
    return { x: 0.5, y: 0.36 };
  }
  const x = Number(rawOrigin.x);
  const y = Number(rawOrigin.y);
  return {
    x: Number.isFinite(x) ? Math.max(0.08, Math.min(0.92, x)) : 0.5,
    y: Number.isFinite(y) ? Math.max(0.08, Math.min(0.92, y)) : 0.36,
  };
}

function createWorkshopInkStage(page, options = {}) {
  const canvasSelector = String(options.selector || "#wh-ink-fx-canvas");
  const controller = inkFx.createInkFxController({
    quietSafety: Boolean(options.quietSafety),
    tension: options.tension !== undefined ? options.tension : 0,
    reducedMotion: Boolean(options.reducedMotion),
  });

  let attached = false;
  let attaching = false;
  let disposed = false;
  let bindGen = 0;

  function resetAttachment() {
    bindGen += 1;
    attached = false;
    attaching = false;
  }

  function syncSafety(lockInfo) {
    if (disposed || !lockInfo) return true;
    const suppressed = controller.setSafetyState({
      quietSafety: Boolean(lockInfo.locked),
      tension: lockInfo.maxTension || 0,
      reducedMotion: Boolean(lockInfo.reducedMotion),
    });
    if (suppressed || lockInfo.locked) {
      resetAttachment();
    }
    return suppressed;
  }

  function ensureCanvasAttached(onReady) {
    if (disposed || !page || page._disposed) return;
    if (controller.isSuppressed()) return;
    if (attached) {
      if (typeof onReady === "function") onReady();
      return;
    }
    if (attaching) return;
    if (typeof wx === "undefined" || typeof wx.createSelectorQuery !== "function") return;

    attaching = true;
    const gen = bindGen;
    try {
      wx.createSelectorQuery()
        .in(page)
        .select(canvasSelector)
        .fields({ node: true, size: true })
        .exec((res) => {
          attaching = false;
          if (disposed || gen !== bindGen || !page || page._disposed || controller.isSuppressed()) {
            return;
          }
          const entry = res && res[0];
          if (!entry || !entry.node || typeof entry.node.getContext !== "function") return;
          const width = Math.max(120, Math.round(Number(entry.width) || 320));
          const height = Math.max(120, Math.round(Number(entry.height) || 560));
          const dpr = getSafeDpr();
          entry.node.width = Math.round(width * dpr);
          entry.node.height = Math.round(height * dpr);
          const ctx = entry.node.getContext("2d");
          if (!ctx) return;
          controller.attachCanvas(entry.node, ctx, width, height, dpr);
          attached = true;
          if (typeof onReady === "function") onReady();
        });
    } catch (e) {
      attaching = false;
    }
  }

  function trigger(kind, origin, opts = {}) {
    if (disposed || !page || page._disposed) return false;
    const isLocked = typeof page.computeQuietSafetyLocked === "function"
      ? page.computeQuietSafetyLocked()
      : controller.isSuppressed();
    if (isLocked) {
      controller.stop(true);
      resetAttachment();
      return false;
    }
    const safeKind = normalizeFxKind(kind);
    const safeOrigin = normalizeOrigin(origin);
    const durationMs = Number.isFinite(Number(opts.durationMs)) ? Number(opts.durationMs) : 880;
    const play = () => {
      if (disposed || !page || page._disposed || controller.isSuppressed()) return;
      controller.playInkBloom({
        kind: safeKind,
        origin: safeOrigin,
        durationMs,
      });
    };
    if (attached) {
      play();
      return true;
    }
    ensureCanvasAttached(play);
    return true;
  }

  function pause() {
    if (disposed) return;
    controller.stop(true);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    resetAttachment();
    controller.destroy();
  }

  return {
    syncSafety,
    trigger,
    pause,
    dispose,
    isSuppressed: () => controller.isSuppressed(),
  };
}

module.exports = {
  ALLOWED_INK_FX_KINDS,
  DK09_CRISIS_HOTLINES,
  detectReducedMotion,
  evaluateQuietSafetyLock,
  createWorkshopInkStage,
};
