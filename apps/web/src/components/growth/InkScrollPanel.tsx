// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 跨模块宣纸水墨手账长卷组件（Stage 17 S17-08）：
// 仅消费 GET /api/progress-summary/ink-scroll 只读聚合契约，严格零日记原文、零个人隐私导出、
// 零惩罚性连续打卡与分数榜单、五路高危/高张力纯白零装饰硬锁。

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../router";
import {
  getInkScroll,
  type InkScrollAssessmentComparison,
  type InkScrollChapter,
  type InkScrollEffectiveCardItem,
  type InkScrollExportCardSummary,
  type InkScrollHotlineItem,
  type InkScrollObservationOverview,
  type InkScrollResponse,
  type InkScrollWindowDays,
  type InkScrollWorkshopStamp,
} from "../../services/domains/parentCompanionApi";
import { DomainApiError } from "../../services/domains/httpClient";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../topic/InkWashFx";
import { DK09_OFFICIAL_HOTLINES } from "../topic/workshopSeriesData";

export interface InkScrollPanelProps {
  loggedIn?: boolean;
  userId?: string;
  quietSafetyMode?: boolean;
  currentTension?: number | null;
  initialWindowDays?: InkScrollWindowDays;
  nextQuery?: string;
  onQuietSafetyChange?: (locked: boolean) => void;
}

const WINDOW_OPTIONS: readonly { days: InkScrollWindowDays; label: string; caption: string }[] = [
  { days: 7, label: "近 7 天", caption: "一周速览" },
  { days: 30, label: "近 30 天", caption: "一月脉络" },
  { days: 90, label: "近 90 天", caption: "一季长卷" },
];

const WORKSHOP_SEAL_GLYPHS: Record<string, string> = {
  pie: "饼图",
  referee: "调音",
  experiment: "微瑕",
  up: "稳住",
  phrases: "换说",
  rule: "留余",
  bedtime: "收尾",
  compare: "停比",
  handoff: "分工",
  repair: "修复",
};

const DEFAULT_WORKSHOP_ORDER: readonly { key: string; title: string }[] = [
  { key: "pie", title: "精力分配饼图" },
  { key: "referee", title: "给内心裁判调低音量" },
  { key: "experiment", title: "微小的不完美实验" },
  { key: "up", title: "稳住当下" },
  { key: "phrases", title: "换个说法" },
  { key: "rule", title: "给规则留点余地" },
  { key: "bedtime", title: "睡前收尾" },
  { key: "compare", title: "刷群时暂停比较" },
  { key: "handoff", title: "放手分工" },
  { key: "repair", title: "冲突后修复" },
];

const CHAPTER_NAV_ITEMS = [
  { id: "s17-scroll-ch-stamps", label: "十间工坊墨印" },
  { id: "s17-scroll-ch-observe", label: "温和观测与松动" },
  { id: "s17-scroll-ch-practice", label: "管用练卡与锚点" },
  { id: "s17-scroll-ch-assess", label: "同量表变化" },
] as const;

const HOTLINE_NOTES: Record<string, string> = {
  "12356": "情绪困扰与心理支持",
  "120": "紧急身体或自伤风险",
  "110": "人身安全或冲突险情",
  "12338": "家庭暴力与权益支持",
};

const KEEPSAKE_CLOSING_LINE = "不必满分，每一次停下来照看自己都算数";

function formatMonthDayCn(isoDate?: string | null): string {
  const raw = String(isoDate || "").trim();
  const matched = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (matched) {
    return `${Number(matched[2])}月${Number(matched[3])}日`;
  }
  return raw.slice(0, 10);
}

function resolveLifetimeTotal(counters?: Record<string, number> | null): number {
  if (!counters || typeof counters !== "object") return 0;
  const tiers =
    (Number(counters.l1) || 0) +
    (Number(counters.l2) || 0) +
    (Number(counters.l3) || 0);
  const direct = Math.max(
    Number(counters.count) || 0,
    Number(counters.practice_count) || 0,
  );
  return Math.max(tiers, direct);
}

function formatMeasuredAverage(obs?: InkScrollObservationOverview | null): string {
  if (!obs || obs.measured_count <= 0 || obs.avg === null || !Number.isFinite(obs.avg)) {
    return "暂无分值记录";
  }
  if (obs.avg === 0) {
    return "均值 0 分（平静）";
  }
  return `均值 ${obs.avg} / 10`;
}

function buildRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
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

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 3,
): number {
  const chars = Array.from(String(text || "").trim());
  if (!chars.length) return startY;
  let line = "";
  let y = startY;
  let drawn = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const next = line + chars[i];
    if (ctx.measureText(next).width > maxWidth && line) {
      drawn += 1;
      if (drawn >= maxLines) {
        ctx.fillText(`${line.slice(0, Math.max(1, line.length - 1))}…`, x, y);
        return y + lineHeight;
      }
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = chars[i];
    } else {
      line = next;
    }
  }
  if (line) {
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

function renderZeroPiiKeepsakeDataUrl(params: {
  windowDays: number;
  startDate: string;
  endDate: string;
  summary: InkScrollExportCardSummary;
}): string | null {
  if (typeof document === "undefined") return null;
  const width = 900;
  const height = 1200;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const styles = window.getComputedStyle(document.documentElement);
  const readVar = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  const paper = readVar("--cp-paper", "#f6f4ef");
  const surface = readVar("--cp-surface", "#fffdf9");
  const primary = readVar("--cp-primary", "#23666e");
  const primaryDeep = readVar("--cp-primary-deep", "#195159");
  const ink = readVar("--cp-ink", "#173c43");
  const inkSoft = readVar("--cp-ink-soft", "#31545a");
  const muted = readVar("--cp-muted", "#536e73");
  const line = readVar("--cp-line", "#e7e1d6");
  const borderStrong = readVar("--cp-border-strong", "#d5cdc0");
  const tealSoft = readVar("--cp-teal-soft", "#e2f0ed");
  const tealLine = readVar("--cp-teal-line", "#bdd7d3");
  const warmBg = readVar("--cp-warm-bg", "#fdf7ee");
  const warmLine = readVar("--cp-warm-line", "#dcc7a8");
  const dangerInk = readVar("--cp-danger-ink", "#8a2f2a");

  const sans = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  const serif = '"Noto Serif SC", "Songti SC", Georgia, serif';

  // Rice-paper base
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);

  // Top & bottom subtle wooden scroll rollers
  ctx.fillStyle = borderStrong;
  buildRoundedRectPath(ctx, 36, 26, width - 72, 16, 8);
  ctx.fill();
  ctx.fillStyle = primary;
  buildRoundedRectPath(ctx, 26, 22, 22, 24, 6);
  ctx.fill();
  buildRoundedRectPath(ctx, width - 48, 22, 22, 24, 6);
  ctx.fill();

  ctx.fillStyle = borderStrong;
  buildRoundedRectPath(ctx, 36, height - 42, width - 72, 16, 8);
  ctx.fill();
  ctx.fillStyle = primary;
  buildRoundedRectPath(ctx, 26, height - 46, 22, 24, 6);
  ctx.fill();
  buildRoundedRectPath(ctx, width - 48, height - 46, 22, 24, 6);
  ctx.fill();

  // Inner rice-paper sheet
  const sheetX = 56;
  const sheetY = 58;
  const sheetW = width - 112;
  const sheetH = height - 116;
  ctx.fillStyle = surface;
  buildRoundedRectPath(ctx, sheetX, sheetY, sheetW, sheetH, 16);
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Subtle inset editorial frame
  ctx.strokeStyle = borderStrong;
  ctx.lineWidth = 1;
  buildRoundedRectPath(ctx, sheetX + 14, sheetY + 14, sheetW - 28, sheetH - 28, 12);
  ctx.stroke();

  const leftX = sheetX + 54;
  const contentW = sheetW - 108;

  // Header kicker & title
  ctx.fillStyle = primary;
  ctx.font = `500 18px ${sans}`;
  ctx.fillText("心安处 宣纸水墨手账留念", leftX, sheetY + 68);

  ctx.fillStyle = ink;
  ctx.font = `600 36px ${serif}`;
  ctx.fillText(`近 ${params.windowDays} 天松动留痕`, leftX, sheetY + 118);

  ctx.fillStyle = muted;
  ctx.font = `400 18px ${sans}`;
  const spanLabel =
    params.startDate && params.endDate
      ? `回顾周期：${params.startDate} 至 ${params.endDate}`
      : `回顾周期：近 ${params.windowDays} 天`;
  ctx.fillText(spanLabel, leftX, sheetY + 154);

  // Decorative vermilion square seal on top right
  const sealSize = 72;
  const sealX = sheetX + sheetW - 54 - sealSize;
  const sealY = sheetY + 52;
  ctx.save();
  ctx.strokeStyle = dangerInk;
  ctx.lineWidth = 2.5;
  buildRoundedRectPath(ctx, sealX, sealY, sealSize, sealSize, 10);
  ctx.stroke();
  ctx.strokeStyle = dangerInk;
  ctx.lineWidth = 1;
  buildRoundedRectPath(ctx, sealX + 5, sealY + 5, sealSize - 10, sealSize - 10, 6);
  ctx.stroke();
  ctx.fillStyle = dangerInk;
  ctx.font = `600 22px ${serif}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("松动", sealX + sealSize / 2, sealY + 25);
  ctx.fillText("留痕", sealX + sealSize / 2, sealY + 49);
  ctx.restore();

  // Horizontal rule
  let cursorY = sheetY + 184;
  ctx.strokeStyle = line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftX, cursorY);
  ctx.lineTo(leftX + contentW, cursorY);
  ctx.stroke();

  // Section 1: Workshop stamps from export_card_summary.workshop_counts (up to all 10 workshops: 5 rows x 2 cols)
  cursorY += 36;
  ctx.fillStyle = primaryDeep;
  ctx.font = `600 22px ${serif}`;
  ctx.fillText("工坊落印", leftX, cursorY);
  cursorY += 18;

  const workshopEntries = Object.entries(params.summary.workshop_counts || {})
    .filter(([title, count]) => String(title || "").trim() && Number(count) > 0)
    .slice(0, 10);

  if (workshopEntries.length > 0) {
    const colGap = 16;
    const rowGap = 10;
    const colW = Math.floor((contentW - colGap) / 2);
    const pillH = 44;
    workshopEntries.forEach(([title, count], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const px = leftX + col * (colW + colGap);
      const py = cursorY + row * (pillH + rowGap);
      ctx.fillStyle = tealSoft;
      buildRoundedRectPath(ctx, px, py, colW, pillH, 10);
      ctx.fill();
      ctx.strokeStyle = tealLine;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const countText = `${count} 次`;
      ctx.fillStyle = primary;
      ctx.font = `600 17px ${sans}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      const countW = ctx.measureText(countText).width;
      ctx.fillText(countText, px + colW - 16, py + pillH / 2);

      ctx.fillStyle = ink;
      ctx.font = `500 17px ${sans}`;
      ctx.textAlign = "left";
      const maxTitleW = Math.max(80, colW - 44 - countW);
      let safeTitle = String(title || "").trim();
      if (ctx.measureText(safeTitle).width > maxTitleW) {
        const chars = Array.from(safeTitle);
        let fitted = "";
        for (const ch of chars) {
          if (ctx.measureText(`${fitted}${ch}…`).width > maxTitleW) break;
          fitted += ch;
        }
        safeTitle = `${fitted || chars[0]}…`;
      }
      ctx.fillText(safeTitle, px + 16, py + pillH / 2);
      ctx.textBaseline = "alphabetic";
    });
    const rows = Math.ceil(workshopEntries.length / 2);
    cursorY += rows * (pillH + rowGap) - rowGap + 34;
  } else {
    ctx.fillStyle = muted;
    ctx.font = `400 18px ${sans}`;
    cursorY += 26;
    ctx.fillText("这一阶段以休整为主，随时可挑一间顺手的工坊留下一枚墨印。", leftX, cursorY);
    cursorY += 34;
  }

  // Section 2: Eased tiles from export_card_summary.eased_tiles
  ctx.fillStyle = primaryDeep;
  ctx.font = `600 22px ${serif}`;
  ctx.fillText("九宫格松动线索", leftX, cursorY);
  cursorY += 18;

  const easedTiles = (params.summary.eased_tiles || [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 6);

  if (easedTiles.length > 0) {
    let tagX = leftX;
    let tagY = cursorY;
    const chipH = 36;
    const chipRowStep = 44;
    ctx.font = `500 16px ${sans}`;
    for (const tile of easedTiles) {
      const label = tile.length > 14 ? `${tile.slice(0, 14)}…` : tile;
      const textW = ctx.measureText(label).width;
      const chipW = Math.min(contentW, textW + 30);
      if (tagX + chipW > leftX + contentW) {
        tagX = leftX;
        tagY += chipRowStep;
      }
      ctx.fillStyle = warmBg;
      buildRoundedRectPath(ctx, tagX, tagY, chipW, chipH, 18);
      ctx.fill();
      ctx.strokeStyle = warmLine;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = inkSoft;
      ctx.textBaseline = "middle";
      ctx.fillText(label, tagX + 15, tagY + chipH / 2);
      ctx.textBaseline = "alphabetic";
      tagX += chipW + 10;
    }
    cursorY = tagY + chipH + 34;
  } else {
    ctx.fillStyle = muted;
    ctx.font = `400 18px ${sans}`;
    cursorY += 24;
    ctx.fillText("完成两次不同日期的九宫格自测后，这里会记下已经松动的地方。", leftX, cursorY);
    cursorY += 34;
  }

  // Section 3: Effective card titles from export_card_summary.effective_card_titles
  ctx.fillStyle = primaryDeep;
  ctx.font = `600 22px ${serif}`;
  ctx.fillText("实测管用练卡", leftX, cursorY);
  cursorY += 26;

  const cardTitles = (params.summary.effective_card_titles || [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 4);

  if (cardTitles.length > 0) {
    ctx.font = `400 18px ${sans}`;
    for (const title of cardTitles) {
      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.arc(leftX + 8, cursorY - 6, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink;
      cursorY = drawWrappedText(ctx, title, leftX + 24, cursorY, contentW - 24, 28, 1);
      cursorY += 4;
    }
    cursorY += 8;
  } else {
    ctx.fillStyle = muted;
    ctx.font = `400 18px ${sans}`;
    ctx.fillText("下次感到紧绷时，可顺手挑一张 1 到 3 分钟短卡试一试。", leftX, cursorY + 4);
    cursorY += 36;
  }

  // Warm closing note band anchored cleanly above privacy footer with zero collision
  const footerY = sheetY + sheetH - 72;
  const closingBoxH = 82;
  const maxClosingY = footerY - 22 - closingBoxH;
  const idealClosingY = sheetY + sheetH - 208;
  const closingBoxY = Math.min(maxClosingY, Math.max(cursorY + 10, idealClosingY));
  ctx.fillStyle = warmBg;
  buildRoundedRectPath(ctx, leftX, closingBoxY, contentW, closingBoxH, 14);
  ctx.fill();
  ctx.strokeStyle = warmLine;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.font = `600 22px ${serif}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`“${KEEPSAKE_CLOSING_LINE}”`, leftX + contentW / 2, closingBoxY + closingBoxH / 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Privacy & clinical boundary footer
  ctx.fillStyle = muted;
  ctx.font = `400 14px ${sans}`;
  ctx.fillText(
    "仅含公开标签与练习次数汇总，不含任何日记原文或个人身份信息。",
    leftX,
    footerY,
  );
  ctx.fillText(
    "心安处非医疗诊断工具，遇紧急危险请拨打 12356 / 120 / 110 / 12338。",
    leftX,
    footerY + 24,
  );

  return canvas.toDataURL("image/png");
}

function getChapter<K extends InkScrollChapter["key"]>(
  chapters: InkScrollChapter[] | undefined,
  key: K,
): Extract<InkScrollChapter, { key: K }> | null {
  if (!Array.isArray(chapters)) return null;
  const found = chapters.find((item) => item.key === key);
  return (found as Extract<InkScrollChapter, { key: K }>) || null;
}

export function InkScrollPanel({
  loggedIn = true,
  userId = "",
  quietSafetyMode = false,
  currentTension = null,
  initialWindowDays = 7,
  nextQuery = "",
  onQuietSafetyChange,
}: InkScrollPanelProps) {
  const [windowDays, setWindowDays] = useState<InkScrollWindowDays>(initialWindowDays);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [entitlementNotice, setEntitlementNotice] = useState("");
  const [scrollData, setScrollData] = useState<InkScrollResponse | null>(null);
  const [keepsakeUrl, setKeepsakeUrl] = useState<string | null>(null);
  const [keepsakeNotice, setKeepsakeNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const inkFxRef = useRef<InkParticleCanvasHandle | null>(null);
  const cacheRef = useRef<Partial<Record<InkScrollWindowDays, InkScrollResponse>>>({});
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset caches cleanly on account change
  useEffect(() => {
    cacheRef.current = {};
    reqSeqRef.current += 1;
    setScrollData(null);
    setErrorMessage("");
    setEntitlementNotice("");
    setKeepsakeUrl(null);
    setKeepsakeNotice("");
  }, [userId]);

  const localTensionLocked =
    typeof currentTension === "number" && Number.isFinite(currentTension) && currentTension >= 8;
  const serverQuietLocked = Boolean(scrollData?.quiet_safety_mode);
  const quietSafetyLocked = Boolean(quietSafetyMode || localTensionLocked || serverQuietLocked);
  const { isQuietLocked: motionLocked } = useQuietSafetyMotion(quietSafetyLocked, currentTension);

  useEffect(() => {
    onQuietSafetyChange?.(serverQuietLocked);
  }, [onQuietSafetyChange, serverQuietLocked]);

  // Immediately clear any preview modal when safety lock engages
  useEffect(() => {
    if (quietSafetyLocked) {
      setKeepsakeUrl(null);
      setKeepsakeNotice("");
    }
  }, [quietSafetyLocked]);

  const loadScroll = useCallback(
    async (targetDays: InkScrollWindowDays, force = false) => {
      if (!loggedIn) return;
      if (quietSafetyMode || localTensionLocked) return;

      const cached = !force ? cacheRef.current[targetDays] : undefined;
      if (cached) {
        setScrollData(cached);
        setErrorMessage("");
        setEntitlementNotice("");
        setLoading(false);
        return;
      }

      const seq = ++reqSeqRef.current;
      setLoading(true);
      setErrorMessage("");
      setEntitlementNotice("");
      try {
        const res = await getInkScroll({
          window_days: targetDays,
          current_tension:
            typeof currentTension === "number" && Number.isFinite(currentTension)
              ? currentTension
              : undefined,
        });
        if (!mountedRef.current || reqSeqRef.current !== seq) return;
        cacheRef.current[targetDays] = res;
        setScrollData(res);
      } catch (err: unknown) {
        if (!mountedRef.current || reqSeqRef.current !== seq) return;
        if (
          err instanceof DomainApiError &&
          (err.status === 403 || err.status === 402 || err.code === "entitlement_required")
        ) {
          setEntitlementNotice(
            err.message || "当前周期暂未开放，可先切换回近 7 天宣纸手账长卷回看。",
          );
          return;
        }
        setErrorMessage(
          err instanceof DomainApiError
            ? err.message
            : "宣纸手账长卷暂时没加载出来，请稍后重试。",
        );
      } finally {
        if (mountedRef.current && reqSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [loggedIn, quietSafetyMode, localTensionLocked, currentTension],
  );

  useEffect(() => {
    if (!loggedIn) return;
    if (quietSafetyMode || localTensionLocked) return;
    void loadScroll(windowDays);
  }, [loggedIn, quietSafetyMode, localTensionLocked, windowDays, loadScroll]);

  // Close keepsake preview modal on Escape
  useEffect(() => {
    if (!keepsakeUrl) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setKeepsakeUrl(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keepsakeUrl]);

  const handleSelectWindow = (nextDays: InkScrollWindowDays) => {
    if (nextDays === windowDays && !entitlementNotice) return;
    setWindowDays(nextDays);
    setKeepsakeUrl(null);
    setKeepsakeNotice("");
    if (!motionLocked && !quietSafetyLocked) {
      inkFxRef.current?.trigger({ kind: "ink-bloom", origin: { x: 0.5, y: 0.22 } });
    }
  };

  const handleJumpChapter = (targetId: string) => {
    if (typeof document === "undefined") return;
    const node = document.getElementById(targetId);
    if (!node) return;
    node.scrollIntoView({
      behavior: motionLocked ? "auto" : "smooth",
      block: "start",
    });
  };

  const handleGenerateKeepsake = () => {
    if (
      exporting ||
      quietSafetyLocked ||
      !scrollData?.export_allowed ||
      !scrollData?.export_card_summary
    ) {
      return;
    }
    setExporting(true);
    setKeepsakeNotice("");
    try {
      const dataUrl = renderZeroPiiKeepsakeDataUrl({
        windowDays: Number(scrollData.window_days) || windowDays,
        startDate: String(scrollData.start_date || ""),
        endDate: String(scrollData.end_date || ""),
        summary: scrollData.export_card_summary,
      });
      if (!dataUrl) {
        setKeepsakeNotice("当前浏览器暂不支持生成留念图，请换用常见浏览器后再试。");
        return;
      }
      setKeepsakeUrl(dataUrl);
      if (!motionLocked && !quietSafetyLocked) {
        inkFxRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.82, y: 0.18 } });
      }
    } catch {
      setKeepsakeNotice("宣纸留念图生成未能完成，请稍后重试。");
    } finally {
      if (mountedRef.current) {
        setExporting(false);
      }
    }
  };

  const handleDownloadKeepsake = () => {
    if (!keepsakeUrl || quietSafetyLocked) return;
    const activeDays = Number(scrollData?.window_days) || windowDays;
    const anchor = document.createElement("a");
    anchor.href = keepsakeUrl;
    anchor.download = `xinan-ink-scroll-${activeDays}d.png`;
    anchor.click();
    setKeepsakeNotice(`已保存宣纸留念图（xinan-ink-scroll-${activeDays}d.png）。`);
  };

  const workshopStamps = useMemo<InkScrollWorkshopStamp[]>(() => {
    if (scrollData?.workshop_stamps && scrollData.workshop_stamps.length > 0) {
      return scrollData.workshop_stamps;
    }
    return DEFAULT_WORKSHOP_ORDER.map((item) => ({
      workshop_key: item.key,
      title: item.title,
      count: 0,
      last_date: null,
      undated_count: 0,
      source: null,
      step_count: 0,
      lifetime_counters: {},
    }));
  }, [scrollData?.workshop_stamps]);

  const activeWorkshopCount = useMemo(
    () => workshopStamps.filter((s) => s.count > 0).length,
    [workshopStamps],
  );

  const observationsChapter = useMemo(
    () => getChapter(scrollData?.chapters, "observations"),
    [scrollData?.chapters],
  );
  const practiceChapter = useMemo(
    () => getChapter(scrollData?.chapters, "practice"),
    [scrollData?.chapters],
  );
  const selfCheckChapter = useMemo(
    () => getChapter(scrollData?.chapters, "self_check_history"),
    [scrollData?.chapters],
  );
  const assessmentsChapter = useMemo(
    () => getChapter(scrollData?.chapters, "assessments"),
    [scrollData?.chapters],
  );

  const quietHotlines = useMemo<InkScrollHotlineItem[]>(() => {
    if (scrollData?.hotlines && scrollData.hotlines.length > 0) {
      return scrollData.hotlines;
    }
    return DK09_OFFICIAL_HOTLINES.map((h) => ({
      number: h.number,
      official_name: h.name,
    }));
  }, [scrollData?.hotlines]);

  // 1. Unauthenticated / Guest invitation state
  if (!loggedIn) {
    return (
      <section className="s17-scroll-guest" aria-labelledby="s17-scroll-guest-title">
        <div className="s17-scroll-roller" aria-hidden="true">
          <span className="s17-scroll-roller-cap" />
          <span className="s17-scroll-roller-bar" />
          <span className="s17-scroll-roller-cap" />
        </div>
        <div className="s17-scroll-guest-body">
          <span className="s17-scroll-kicker">宣纸水墨手账长卷</span>
          <h2 id="s17-scroll-guest-title" className="s17-scroll-title">
            把十间工坊的落印与松动，慢慢收进一卷宣纸手账
          </h2>
          <p className="s17-scroll-lead">
            登录后即可在网页与小程序间同步展开近 7 天、30 天与 90 天长卷，回看工坊墨印、温和观测、实测管用练卡与同量表变化，并支持导出不含日记原文与个人信息的宣纸留念图。
          </p>
          <div className="cp-row">
            <AppLink className="cp-btn cp-btn-primary" to={`/login${nextQuery}`}>
              登录后展卷回看
            </AppLink>
            <AppLink className="cp-btn cp-btn-secondary" to="/companion/topic">
              先逛逛松动完美工坊
            </AppLink>
          </div>
        </div>
        <div className="s17-scroll-roller" aria-hidden="true">
          <span className="s17-scroll-roller-cap" />
          <span className="s17-scroll-roller-bar" />
          <span className="s17-scroll-roller-cap" />
        </div>
      </section>
    );
  }

  // 2. 5-Way Pure-White Zero-Decoration Quiet Safety Mode Lock (ZERO canvas, ZERO particles, ZERO export)
  if (quietSafetyLocked) {
    return (
      <section
        className="s17-scroll-quiet-lock"
        data-quiet-safety="true"
        role="alert"
        aria-labelledby="s17-scroll-quiet-title"
      >
        <h2 id="s17-scroll-quiet-title" className="s17-scroll-quiet-title">
          先放下回顾，把眼下的安全与喘息放在第一位
        </h2>
        <p className="s17-scroll-quiet-copy">
          {scrollData?.message ||
            "先放下回顾，给自己一点喘息的时间。需要支持时，可以联系身边信任的人或拨打下面的电话。"}
        </p>

        <div className="s17-scroll-hotline-grid" aria-label="官方紧急求助电话">
          {quietHotlines.map((line) => (
            <a
              key={line.number}
              href={`tel:${line.number}`}
              className="s17-scroll-hotline-card"
            >
              <strong className="s17-scroll-hotline-num cp-tabular-nums">{line.number}</strong>
              <span className="s17-scroll-hotline-name">{line.official_name}</span>
              {HOTLINE_NOTES[line.number] ? (
                <span className="s17-scroll-hotline-note">{HOTLINE_NOTES[line.number]}</span>
              ) : null}
            </a>
          ))}
        </div>

        <div className="cp-row">
          <AppLink to="/emergency" className="cp-btn cp-btn-danger">
            打开紧急求助指引
          </AppLink>
        </div>
      </section>
    );
  }

  const canExportKeepsake = Boolean(
    !quietSafetyLocked && scrollData?.export_allowed && scrollData?.export_card_summary,
  );
  const effectiveCards: InkScrollEffectiveCardItem[] = practiceChapter?.effective_cards || [];
  const anchorsInfo = practiceChapter?.if_then_anchors || {
    count: 0,
    undated_count: 0,
    worked_count: 0,
  };
  const comparisons: InkScrollAssessmentComparison[] = assessmentsChapter?.comparisons || [];
  const easedTiles = selfCheckChapter?.eased_tiles || scrollData?.highlights || [];
  const newTiles = selfCheckChapter?.new_tiles || [];

  return (
    <section className="s17-scroll-stage" aria-labelledby="s17-scroll-main-title">
      {/* Top Scroll Roller */}
      <div className="s17-scroll-roller" aria-hidden="true">
        <span className="s17-scroll-roller-cap" />
        <span className="s17-scroll-roller-bar" />
        <span className="s17-scroll-roller-cap" />
      </div>

      {/* Rice-Paper Unfurled Scroll Body */}
      <div className="s17-scroll-sheet">
        {!motionLocked ? (
          <InkParticleCanvas
            ref={inkFxRef}
            quietSafetyMode={quietSafetyLocked}
            currentTension={currentTension}
            className="s17-scroll-fx-layer"
          />
        ) : null}

        {/* Folio Header + Window Switcher + Keepsake Export */}
        <header className="s17-scroll-header">
          <div className="s17-scroll-header-copy">
            <span className="s17-scroll-kicker">宣纸水墨手账长卷</span>
            <h2 id="s17-scroll-main-title" className="s17-scroll-title">
              松动留痕与自我照看
            </h2>
            <p className="s17-scroll-subtitle cp-tabular-nums">
              {scrollData?.start_date && scrollData?.end_date
                ? `${scrollData.start_date} 至 ${scrollData.end_date}`
                : `近 ${windowDays} 天回顾窗口`}
              {scrollData
                ? ` ｜ 本周期已落印 ${activeWorkshopCount} 间工坊，不计断签也不打分`
                : ""}
            </p>
          </div>

          <div className="s17-scroll-controls">
            <div className="s17-scroll-window-seg" role="group" aria-label="切换长卷时间窗口">
              {WINDOW_OPTIONS.map((opt) => {
                const active = windowDays === opt.days;
                return (
                  <button
                    key={opt.days}
                    type="button"
                    className={`s17-scroll-window-btn${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => handleSelectWindow(opt.days)}
                  >
                    <span className="s17-scroll-window-label">{opt.label}</span>
                    <span className="s17-scroll-window-cap">{opt.caption}</span>
                  </button>
                );
              })}
            </div>

            {canExportKeepsake ? (
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm s17-scroll-export-btn"
                disabled={exporting}
                onClick={handleGenerateKeepsake}
              >
                {exporting ? "正在铺纸落印…" : "导出宣纸留念图"}
              </button>
            ) : null}
          </div>
        </header>

        {keepsakeNotice ? (
          <p className="cp-help cp-copy-success s17-scroll-notice" role="status">
            {keepsakeNotice}
          </p>
        ) : null}

        {entitlementNotice ? (
          <div className="s17-scroll-callout" role="status">
            <p className="cp-copy-flush">{entitlementNotice}</p>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => handleSelectWindow(7)}
            >
              回到近 7 天长卷
            </button>
          </div>
        ) : null}

        {errorMessage ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            <p className="cp-copy-flush">{errorMessage}</p>
            <div>
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => void loadScroll(windowDays, true)}
              >
                重新展开长卷
              </button>
            </div>
          </div>
        ) : null}

        {loading && !scrollData ? (
          <div className="s17-scroll-loading" aria-live="polite">
            <p className="cp-copy-flush">正在徐徐展开你的宣纸手账长卷…</p>
          </div>
        ) : null}

        {scrollData ? (
          <>
            {/* Editorial Chapter Anchor Rail */}
            <nav className="s17-scroll-chapter-nav" aria-label="长卷章节目录">
              {CHAPTER_NAV_ITEMS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  className="s17-scroll-chapter-pill"
                  onClick={() => handleJumpChapter(item.id)}
                >
                  <span className="s17-scroll-chapter-num cp-tabular-nums">0{idx + 1}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>

            {/* Chapter 1: 10 Workshop Ink Stamps Axis */}
            <section
              id="s17-scroll-ch-stamps"
              className="s17-scroll-chapter"
              aria-labelledby="s17-scroll-h1"
            >
              <div className="s17-scroll-chapter-head">
                <div>
                  <span className="s17-scroll-chapter-kicker">第一卷</span>
                  <h3 id="s17-scroll-h1" className="s17-scroll-chapter-title">
                    十间工坊墨印轴
                  </h3>
                </div>
                <p className="s17-scroll-chapter-hint">
                  点任意一枚工坊印记，即可直接回到对应工坊继续练习
                </p>
              </div>

              <div className="s17-scroll-stamps-grid">
                {workshopStamps.map((stamp) => {
                  const lifetimeTotal = resolveLifetimeTotal(stamp.lifetime_counters);
                  const isWindowActive = stamp.count > 0;
                  const isLifetimeOnly =
                    !isWindowActive && (stamp.undated_count > 0 || lifetimeTotal > 0);
                  const glyph = WORKSHOP_SEAL_GLYPHS[stamp.workshop_key] || "工坊";

                  return (
                    <AppLink
                      key={stamp.workshop_key}
                      to={`/companion/topic?workshop=${encodeURIComponent(stamp.workshop_key)}`}
                      className={`s17-scroll-stamp-card${
                        isWindowActive
                          ? " is-inked"
                          : isLifetimeOnly
                            ? " is-remembered"
                            : " is-untouched"
                      }`}
                    >
                      <div className="s17-scroll-stamp-top">
                        <div className="s17-scroll-stamp-heading">
                          <strong className="s17-scroll-stamp-title">{stamp.title}</strong>
                          <span className="s17-scroll-stamp-meta cp-tabular-nums">
                            {isWindowActive
                              ? `本周期 ${stamp.count} 次`
                              : isLifetimeOnly
                                ? "此前留过练习痕迹"
                                : "尚未落印"}
                          </span>
                        </div>
                        {isWindowActive ? (
                          <InkStampSeal
                            label={glyph}
                            sublabel={`${stamp.count}次`}
                            tone={stamp.count >= 3 ? "vermilion" : "celadon"}
                            size="sm"
                            stamped={true}
                            quietSafetyMode={quietSafetyLocked}
                            currentTension={currentTension}
                          />
                        ) : isLifetimeOnly ? (
                          <InkStampSeal
                            label={glyph}
                            sublabel="留痕"
                            tone="ink"
                            size="sm"
                            stamped={true}
                            quietSafetyMode={quietSafetyLocked}
                            currentTension={currentTension}
                          />
                        ) : (
                          <span className="s17-scroll-seal-ghost" aria-hidden="true">
                            {glyph}
                          </span>
                        )}
                      </div>

                      <div className="s17-scroll-stamp-foot">
                        {stamp.last_date ? (
                          <span className="s17-scroll-stamp-date cp-tabular-nums">
                            最近 {formatMonthDayCn(stamp.last_date)}
                          </span>
                        ) : null}
                        {stamp.undated_count > 0 ? (
                          <span className="s17-scroll-stamp-undated cp-tabular-nums">
                            另有 {stamp.undated_count} 条未标日期记录
                          </span>
                        ) : null}
                        {!stamp.last_date && stamp.undated_count === 0 ? (
                          <span className="s17-scroll-stamp-action">
                            {isLifetimeOnly ? "点击续练" : "进入工坊试一试"}
                          </span>
                        ) : null}
                      </div>
                    </AppLink>
                  );
                })}
              </div>
            </section>

            {/* Chapter 2: Calm Observations + 9-Grid Eased Tiles */}
            <section
              id="s17-scroll-ch-observe"
              className="s17-scroll-chapter"
              aria-labelledby="s17-scroll-h2"
            >
              <div className="s17-scroll-chapter-head">
                <div>
                  <span className="s17-scroll-chapter-kicker">第二卷</span>
                  <h3 id="s17-scroll-h2" className="s17-scroll-chapter-title">
                    温和观测与九宫格松动
                  </h3>
                </div>
                <p className="s17-scroll-chapter-hint">
                  只整理频次、均值与松动方向，绝不展开私人日记原文
                </p>
              </div>

              <div className="s17-scroll-two-col">
                <div className="s17-scroll-subpanel">
                  <h4 className="s17-scroll-subpanel-title">温和观测汇总</h4>
                  <div className="s17-scroll-obs-list">
                    <div className="s17-scroll-obs-row">
                      <div>
                        <span className="s17-scroll-obs-label">情绪温度计</span>
                        <p className="s17-scroll-obs-meta cp-tabular-nums">
                          {observationsChapter && observationsChapter.thermometer.count > 0
                            ? `${formatMeasuredAverage(observationsChapter.thermometer)}（已测 ${observationsChapter.thermometer.measured_count} 次）`
                            : "本周期暂未记温度，想留痕时随时 10 秒记一笔"}
                        </p>
                      </div>
                      <strong className="s17-scroll-obs-num cp-tabular-nums">
                        {observationsChapter?.thermometer.count ?? 0} 次
                      </strong>
                    </div>

                    <div className="s17-scroll-obs-row">
                      <div>
                        <span className="s17-scroll-obs-label">情绪日记留痕</span>
                        <p className="s17-scroll-obs-meta cp-tabular-nums">
                          {observationsChapter && observationsChapter.diaries.count > 0
                            ? `${formatMeasuredAverage(observationsChapter.diaries)}，原文仅安全保存在你的日记本`
                            : "本周期暂未写日记，记下具体画面有助于看清触发点"}
                        </p>
                      </div>
                      <strong className="s17-scroll-obs-num cp-tabular-nums">
                        {observationsChapter?.diaries.count ?? 0} 篇
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="s17-scroll-subpanel">
                  <div className="cp-row-between">
                    <h4 className="s17-scroll-subpanel-title">九宫格自测松动</h4>
                    <AppLink className="cp-text-link" to="/companion/topic">
                      去做九宫格自测
                    </AppLink>
                  </div>

                  {selfCheckChapter?.available ? (
                    <div className="cp-stack-sm">
                      <div className="s17-scroll-tile-block">
                        <span className="s17-scroll-tile-label">已看到松动的卡点</span>
                        {easedTiles.length > 0 ? (
                          <div className="s17-scroll-chip-wrap">
                            {easedTiles.map((tile) => (
                              <span key={tile} className="s17-scroll-eased-chip">
                                {tile}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="cp-help cp-copy-flush">
                            两次对照整体平稳，按自己的节奏慢慢松绑就好。
                          </p>
                        )}
                      </div>

                      {newTiles.length > 0 ? (
                        <div className="s17-scroll-tile-block">
                          <span className="s17-scroll-tile-label">
                            近期新觉察到的卡点（看见本身就是照看自己）
                          </span>
                          <div className="s17-scroll-chip-wrap">
                            {newTiles.map((tile) => (
                              <span key={tile} className="s17-scroll-new-chip">
                                {tile}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="cp-stack-xs">
                      <p className="cp-help cp-copy-flush">
                        在所选时间窗内留下两次不同日期的九宫格自测后，这里会温柔标出哪些地方已经松了一点。
                      </p>
                      {selfCheckChapter && selfCheckChapter.history_count > 0 ? (
                        <p className="cp-help cp-copy-flush cp-tabular-nums">
                          本周期已记录 {selfCheckChapter.history_count} 次带日期自测，过几天再测一次就能形成前后对照。
                        </p>
                      ) : null}
                      {selfCheckChapter && selfCheckChapter.undated_count > 0 ? (
                        <p className="cp-help cp-copy-flush cp-tabular-nums">
                          另有 {selfCheckChapter.undated_count} 条未标日期的旧记录，不参与先后顺序比较。
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Chapter 3: Effective Practice Cards + If-Then Anchors */}
            <section
              id="s17-scroll-ch-practice"
              className="s17-scroll-chapter"
              aria-labelledby="s17-scroll-h3"
            >
              <div className="s17-scroll-chapter-head">
                <div>
                  <span className="s17-scroll-chapter-kicker">第三卷</span>
                  <h3 id="s17-scroll-h3" className="s17-scroll-chapter-title">
                    实测管用练卡与情境锚点
                  </h3>
                </div>
                <div className="cp-row cp-row-tight">
                  <AppLink className="cp-text-link" to="/companion/training">
                    前往练习卡
                  </AppLink>
                  <AppLink className="cp-text-link" to="/companion/growth?tab=plan">
                    能力与工具台
                  </AppLink>
                </div>
              </div>

              <div className="s17-scroll-two-col">
                <div className="s17-scroll-subpanel">
                  <h4 className="s17-scroll-subpanel-title">实测管用练卡</h4>
                  {effectiveCards.length > 0 ? (
                    <div className="s17-scroll-list">
                      {effectiveCards.map((card, idx) => {
                        const hasCooling =
                          card.measured_count > 0 &&
                          card.avg_cooling_delta !== null &&
                          Number.isFinite(card.avg_cooling_delta);
                        const deltaVal = hasCooling ? Number(card.avg_cooling_delta) : null;
                        return (
                          <div
                            key={`${card.card_title}-${idx}`}
                            className="s17-scroll-list-row"
                          >
                            <div className="s17-scroll-list-main">
                              <strong className="s17-scroll-list-title">{card.card_title}</strong>
                              <span className="cp-help cp-tabular-nums">
                                完成 {card.completed_count} 次
                                {card.last_completed_at
                                  ? `，最近 ${formatMonthDayCn(card.last_completed_at)}`
                                  : ""}
                              </span>
                            </div>
                            <span
                              className={`s17-scroll-delta-pill cp-tabular-nums${
                                deltaVal !== null && deltaVal > 0
                                  ? " is-calm"
                                  : deltaVal !== null && deltaVal < 0
                                    ? " is-warm"
                                    : " is-muted"
                              }`}
                            >
                              {deltaVal !== null
                                ? deltaVal > 0
                                  ? `均降 ${deltaVal} 分（${card.measured_count} 次）`
                                  : deltaVal === 0
                                    ? `基本持平（${card.measured_count} 次）`
                                    : `波动 ${Math.abs(deltaVal)} 分（${card.measured_count} 次）`
                                : "未测前后温度"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="cp-stack-xs">
                      <p className="cp-help cp-copy-flush">
                        本周期还没有完成练习卡打卡。下次感到紧绷时，挑一张 1 到 3 分钟短卡试一试，并记下练前与练后温度，就能看出哪张卡最适合你。
                      </p>
                      <div>
                        <AppLink className="cp-text-link" to="/companion/training">
                          去挑一张短练习卡
                        </AppLink>
                      </div>
                    </div>
                  )}
                </div>

                <div className="s17-scroll-subpanel">
                  <h4 className="s17-scroll-subpanel-title">如果-就情境锚点</h4>
                  <div className="s17-scroll-anchor-metrics">
                    <div className="s17-scroll-anchor-stat">
                      <span className="s17-scroll-obs-label">本周期带日期锚点</span>
                      <strong className="s17-scroll-obs-num cp-tabular-nums">
                        {anchorsInfo.count} 条
                      </strong>
                    </div>
                    <div className="s17-scroll-anchor-stat">
                      <span className="s17-scroll-obs-label">复盘标为管用</span>
                      <strong className="s17-scroll-obs-num s17-scroll-obs-num--celadon cp-tabular-nums">
                        {anchorsInfo.worked_count} 条
                      </strong>
                    </div>
                  </div>
                  {anchorsInfo.undated_count > 0 ? (
                    <p className="cp-help cp-copy-flush cp-tabular-nums">
                      另有 {anchorsInfo.undated_count} 条未标日期的历史锚点保存在情境工具箱中。
                    </p>
                  ) : null}
                  <p className="cp-help cp-copy-flush">
                    把高耗电时段写成一句“如果……我就先……”，关键时刻更容易轻轻接住自己。
                  </p>
                  <div>
                    <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/growth?tab=plan">
                      前往能力与工具台维护锚点
                    </AppLink>
                  </div>
                </div>
              </div>
            </section>

            {/* Chapter 4: Strictly Comparable Same-Scale Assessments */}
            <section
              id="s17-scroll-ch-assess"
              className="s17-scroll-chapter"
              aria-labelledby="s17-scroll-h4"
            >
              <div className="s17-scroll-chapter-head">
                <div>
                  <span className="s17-scroll-chapter-kicker">第四卷</span>
                  <h3 id="s17-scroll-h4" className="s17-scroll-chapter-title">
                    同量表可比变化
                  </h3>
                </div>
                <AppLink className="cp-text-link" to="/companion/assessment">
                  查看支持性测评
                </AppLink>
              </div>

              {comparisons.length > 0 ? (
                <div className="s17-scroll-list">
                  {comparisons.map((item, idx) => {
                    const comparable = Boolean(
                      item.comparable_to_previous &&
                        item.total_delta !== null &&
                        Number.isFinite(item.total_delta),
                    );
                    const delta = comparable ? Number(item.total_delta) : null;
                    return (
                      <div
                        key={`${item.worksheet_title}-${item.date_iso}-${idx}`}
                        className="s17-scroll-list-row"
                      >
                        <div className="s17-scroll-list-main">
                          <strong className="s17-scroll-list-title">{item.worksheet_title}</strong>
                          <span className="cp-help cp-tabular-nums">
                            {formatMonthDayCn(item.date_iso)}
                          </span>
                        </div>
                        {comparable && delta !== null ? (
                          <span
                            className={`s17-scroll-delta-pill cp-tabular-nums${
                              delta < 0 ? " is-calm" : delta > 0 ? " is-warm" : " is-muted"
                            }`}
                          >
                            {delta < 0
                              ? `较上次同版降 ${Math.abs(delta)} 分`
                              : delta > 0
                                ? `较上次同版升 ${delta} 分`
                                : "与上次同版持平"}
                          </span>
                        ) : (
                          <span className="s17-scroll-delta-pill is-muted">
                            换版或首次记录，仅作单次参考
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="cp-help cp-copy-flush">
                  本周期暂未完成支持性测评。需要纵向对照压力或自我关怀变化时，随时可以做一份短测评。
                </p>
              )}
            </section>

            {/* Warm Scroll Closing Colophon */}
            <footer className="s17-scroll-colophon">
              <p className="s17-scroll-colophon-quote">“{KEEPSAKE_CLOSING_LINE}”</p>
              <p className="cp-help cp-copy-flush">
                本长卷仅作自我观察与温和回顾，不构成临床心理诊断或评分排名。
              </p>
            </footer>
          </>
        ) : null}
      </div>

      {/* Bottom Scroll Roller */}
      <div className="s17-scroll-roller" aria-hidden="true">
        <span className="s17-scroll-roller-cap" />
        <span className="s17-scroll-roller-bar" />
        <span className="s17-scroll-roller-cap" />
      </div>

      {/* Zero-PII Keepsake Preview Modal */}
      {keepsakeUrl && !quietSafetyLocked ? (
        <div
          className="s17-scroll-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="s17-scroll-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setKeepsakeUrl(null);
            }
          }}
        >
          <div className="s17-scroll-modal">
            <div className="s17-scroll-modal-head">
              <div className="s17-scroll-modal-head-copy">
                <h3 id="s17-scroll-modal-title" className="s17-scroll-modal-title">
                  宣纸手账留念图预览
                </h3>
                <p className="cp-help cp-copy-flush">
                  仅包含工坊次数、九宫格松动标签与管用练卡名称，不含任何日记原文、姓名或联系方式。
                </p>
              </div>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm s17-scroll-modal-close"
                onClick={() => setKeepsakeUrl(null)}
              >
                关闭
              </button>
            </div>

            <div className="s17-scroll-modal-preview">
              <img
                src={keepsakeUrl}
                alt="心安处宣纸手账留念图预览"
                className="s17-scroll-modal-img"
              />
            </div>

            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-primary"
                onClick={handleDownloadKeepsake}
              >
                保存留念图 PNG
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-outline"
                onClick={() => setKeepsakeUrl(null)}
              >
                暂不保存
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default InkScrollPanel;
