// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 7 / 30 / 90 天可视化模式图谱区块（Stage 16 P16-03 · Stage 17 S17-02 触感升级）：
// 严守高危/安全优先零图表硬锁；0 分平静合法保留；全中文白话零内部码；零硬编码 hex 色值。
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../router";
import type {
  DeepReportPeriodDayItem,
  DeepReportPreview,
  DeepReportSnapshot,
  DeepReportWindowDays,
} from "../../services/domains/growthCommerceApi";
import { DK09_OFFICIAL_HOTLINES } from "../topic/workshopSeriesData";
import {
  InkCurtainCompare,
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
  type InkParticleOrigin,
} from "../topic/InkWashFx";

export interface DrainSlotAnchorHandoff {
  slotKey: string;
  slotLabel: string;
  hours: string;
  scene: string;
}

export interface PatternMapChartsSectionProps {
  windowDays: DeepReportWindowDays;
  onChangeWindowDays: (days: DeepReportWindowDays) => void;
  enabled: boolean;
  loading: boolean;
  preview: DeepReportPreview | null;
  report: DeepReportSnapshot | null;
  entitlementRequired: boolean;
  paymentReady?: boolean;
  generating: boolean;
  message: string;
  highRisk: boolean;
  onGenerate: () => void;
  onImportSeedCards: () => void;
  onCreateAnchorFromSlot?: (payload: DrainSlotAnchorHandoff) => void;
  resolveCardTitle: (cardId?: string | null, explicitTitle?: string | null) => string;
}

const WINDOW_OPTIONS: readonly { days: DeepReportWindowDays; label: string; sub: string }[] = [
  { days: 7, label: "近 7 天", sub: "基础速览" },
  { days: 30, label: "近 30 天", sub: "月度模式" },
  { days: 90, label: "近 90 天", sub: "季度沉淀" },
];

const SLOT_SPECS: readonly { key: string; label: string; hours: string; spanHours: number }[] = [
  { key: "morning", label: "早晨", hours: "06:00-09:00", spanHours: 3 },
  { key: "daytime", label: "白天", hours: "09:00-17:00", spanHours: 8 },
  { key: "evening", label: "傍晚", hours: "17:00-20:00", spanHours: 3 },
  { key: "night", label: "晚上", hours: "20:00-23:00", spanHours: 3 },
  { key: "late_night", label: "深夜", hours: "23:00-06:00", spanHours: 7 },
];

const SLOT_SHORT_MAP: Record<string, string> = {
  morning: "早晨",
  daytime: "白天",
  evening: "傍晚",
  night: "晚上",
  late_night: "深夜",
};

const FACTOR_PLAIN_LABELS: Record<string, string> = {
  "LF-A": "高标准苛责与评价压力",
  "LF-B": "催促控制与节律拉扯",
  "LF-C": "情绪压抑与冲动爆发",
  "LF-D": "精力透支与分工负荷",
  "LF-E": "冲突冷战与修复空间",
};

const SECTION_FALLBACK_LABELS: Record<string, string> = {
  period_series: "每日起伏与情绪轨迹",
  hourly_drain_profile: "一日耗电时段分布",
  pattern_map: "个人压力模式图谱",
  scene_time: "高频拉紧时段",
  scene_words: "场景常见感受词",
  scene_cards: "练完微卡的温度变化",
  worksheet_compare: "同量表前后对照",
  vs_previous: "与上一周期对照",
  own_words: "你写下的原话回看",
};

const WORKSHEET_TITLE_FALLBACKS: Record<string, string> = {
  pba: "养育倦怠自评表",
  scs_sf: "自我关怀短表",
  erq: "情绪调节问卷",
  prfq: "养育心智化问卷",
  aps_r: "高标准与一致感量表",
  fmps: "多维完美主义问卷",
};

const DIRTY_SCENES = new Set(["情绪温度计记录"]);
const INTERNAL_CODE_RE = /\b(?:LF-[A-E]|CL-0[1-7]|K-\d{2,3}|E-\d{2,3}|SA-\d{1,2}|L[0-3])\b[：:\s-]*/gi;
const RAW_SNAKE_CODE_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i;

function isFiniteNum(value: unknown): value is number {
  return value !== null && value !== undefined && typeof value !== "boolean" && value !== "" && Number.isFinite(Number(value));
}

function sanitizeText(raw?: string | null): string {
  return String(raw || "")
    .replace(INTERNAL_CODE_RE, "")
    .replace(/情绪温度计记录/g, "日常温度快记")
    .replace(/\u00b7+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function isCleanScene(raw?: string | null): boolean {
  const s = sanitizeText(raw);
  if (!s) return false;
  if (DIRTY_SCENES.has(s)) return false;
  if (/^[\d\s._\-/]+$/.test(s)) return false;
  if (RAW_SNAKE_CODE_RE.test(s)) return false;
  return true;
}

function formatScene(raw?: string | null, fallback = "日常养育"): string {
  const s = sanitizeText(raw);
  if (!s || /^[\d\s._\-/]+$/.test(s) || RAW_SNAKE_CODE_RE.test(s)) return fallback;
  return s;
}

function formatWorksheetTitle(worksheetId?: string | null, explicitTitle?: string | null): string {
  const cleanTitle = sanitizeText(explicitTitle);
  if (cleanTitle && !RAW_SNAKE_CODE_RE.test(cleanTitle)) return cleanTitle;
  const key = String(worksheetId || "").trim().toLowerCase();
  if (key && WORKSHEET_TITLE_FALLBACKS[key]) return WORKSHEET_TITLE_FALLBACKS[key];
  return "支持性自评量表";
}

function formatMonthDayCn(isoDate: string): string {
  const m = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[2])}月${Number(m[3])}日` : String(isoDate || "");
}

function formatSlashDate(isoDate: string): string {
  const m = String(isoDate || "").match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : String(isoDate || "");
}

function formatDayNum(isoDate: string, fallbackIdx: number): string {
  const m = String(isoDate || "").match(/^\d{4}-\d{2}-(\d{2})/);
  return m ? String(Number(m[1])) : String(fallbackIdx + 1);
}

function formatTempLabel(value: number | null | undefined): string {
  if (!isFiniteNum(value)) return "未记温度";
  const num = Number(value);
  return num === 0 ? "0 分平静" : `${num} / 10`;
}

function tempTone(value: number | null | undefined, hasRecord: boolean): "empty" | "zero" | "calm" | "mid" | "high" {
  if (!hasRecord || !isFiniteNum(value)) return "empty";
  const num = Number(value);
  if (num === 0) return "zero";
  if (num <= 3) return "calm";
  if (num <= 6) return "mid";
  return "high";
}

function formatCoolingDrop(drop: number, count: number): string {
  if (!Number.isFinite(drop) || drop === 0) return `中位变化不大（${count} 次）`;
  if (drop > 0) return `中位降 ${drop} 分（${count} 次）`;
  return `中位升 ${Math.abs(drop)} 分（${count} 次）`;
}

interface CurveNode {
  x: number;
  y: number;
  yMin: number;
  yMax: number;
  median: number;
  min: number;
  max: number;
  label: string;
  primaryDayIndex: number;
  count: number;
}

function buildCurveGeometry(days: DeepReportPeriodDayItem[], windowDays: DeepReportWindowDays) {
  const width = 620;
  const height = 174;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const usableW = width - padLeft - padRight;
  const usableH = height - padTop - padBottom;

  const mapY = (val: number) => {
    const clamped = Math.max(0, Math.min(10, Number(val)));
    return Math.round((padTop + ((10 - clamped) / 10) * usableH) * 10) / 10;
  };

  interface Bucket {
    label: string;
    primaryDayIndex: number;
    median: number | null;
    min: number | null;
    max: number | null;
    count: number;
  }

  const buckets: Bucket[] = [];
  if (windowDays === 90 && days.length > 35) {
    for (let i = 0; i < days.length; i += 3) {
      const slice = days.slice(i, i + 3);
      const measured = slice
        .map((d, offset) => ({ d, dayIdx: i + offset }))
        .filter((x) => isFiniteNum(x.d.median_intensity));
      const totalCount = slice.reduce((acc, d) => acc + (d.count || 0), 0);
      if (measured.length > 0) {
        const vals = measured.map((x) => Number(x.d.median_intensity)).sort((a, b) => a - b);
        const mid = Math.floor(vals.length / 2);
        const med = vals.length % 2 ? vals[mid] : Math.round(((vals[mid - 1] + vals[mid]) / 2) * 10) / 10;
        const mins = measured.map((x) => (isFiniteNum(x.d.min_intensity) ? Number(x.d.min_intensity) : Number(x.d.median_intensity)));
        const maxs = measured.map((x) => (isFiniteNum(x.d.max_intensity) ? Number(x.d.max_intensity) : Number(x.d.median_intensity)));
        buckets.push({
          label: formatSlashDate(slice[0].date),
          primaryDayIndex: measured[measured.length - 1].dayIdx,
          median: med,
          min: Math.min(...mins),
          max: Math.max(...maxs),
          count: totalCount,
        });
      } else {
        buckets.push({
          label: formatSlashDate(slice[0].date),
          primaryDayIndex: i,
          median: null,
          min: null,
          max: null,
          count: totalCount,
        });
      }
    }
  } else {
    days.forEach((d, idx) => {
      buckets.push({
        label: formatSlashDate(d.date),
        primaryDayIndex: idx,
        median: isFiniteNum(d.median_intensity) ? Number(d.median_intensity) : null,
        min: isFiniteNum(d.min_intensity) ? Number(d.min_intensity) : null,
        max: isFiniteNum(d.max_intensity) ? Number(d.max_intensity) : null,
        count: d.count || 0,
      });
    });
  }

  const totalSlots = Math.max(1, buckets.length);
  const nodes: CurveNode[] = [];
  const xAxisLabels: Array<{ x: number; label: string }> = [];
  const labelStep = totalSlots <= 7 ? 1 : totalSlots <= 16 ? 3 : Math.max(1, Math.ceil(totalSlots / 6));

  buckets.forEach((b, idx) => {
    const x =
      totalSlots === 1
        ? Math.round((padLeft + usableW / 2) * 10) / 10
        : Math.round((padLeft + (idx / (totalSlots - 1)) * usableW) * 10) / 10;
    if (idx === 0 || idx === totalSlots - 1 || idx % labelStep === 0) {
      xAxisLabels.push({ x, label: b.label });
    }
    if (b.median !== null) {
      const minVal = b.min !== null ? b.min : b.median;
      const maxVal = b.max !== null ? b.max : b.median;
      nodes.push({
        x,
        y: mapY(b.median),
        yMin: mapY(minVal),
        yMax: mapY(maxVal),
        median: b.median,
        min: minVal,
        max: maxVal,
        label: b.label,
        primaryDayIndex: b.primaryDayIndex,
        count: b.count,
      });
    }
  });

  let linePath = "";
  let areaPath = "";
  if (nodes.length === 1) {
    linePath = `M ${nodes[0].x} ${nodes[0].y}`;
  } else if (nodes.length === 2) {
    linePath = `M ${nodes[0].x} ${nodes[0].y} L ${nodes[1].x} ${nodes[1].y}`;
  } else if (nodes.length > 2) {
    const minY = padTop;
    const maxY = padTop + usableH;
    const clampY = (y: number) => Math.round(Math.max(minY, Math.min(maxY, y)) * 10) / 10;
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const segs = [`M ${nodes[0].x} ${nodes[0].y}`];
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const a = nodes[Math.max(0, i - 1)];
      const b = nodes[i];
      const c = nodes[i + 1];
      const d = nodes[Math.min(nodes.length - 1, i + 2)];
      segs.push(
        `C ${r1(b.x + (c.x - a.x) / 6)} ${clampY(b.y + (c.y - a.y) / 6)}, ${r1(c.x - (d.x - b.x) / 6)} ${clampY(c.y - (d.y - b.y) / 6)}, ${c.x} ${c.y}`,
      );
    }
    linePath = segs.join(" ");
  }

  if (nodes.length >= 2) {
    const baseline = padTop + usableH;
    areaPath = `${linePath} L ${nodes[nodes.length - 1].x} ${baseline} L ${nodes[0].x} ${baseline} Z`;
  }

  return { width, height, padLeft, padRight, padTop, padBottom, usableH, nodes, xAxisLabels, linePath, areaPath };
}

export function PatternMapChartsSection(props: PatternMapChartsSectionProps) {
  const {
    windowDays,
    onChangeWindowDays,
    enabled,
    loading,
    preview,
    report,
    entitlementRequired,
    paymentReady,
    generating,
    message,
    highRisk,
    onGenerate,
    onImportSeedCards,
    onCreateAnchorFromSlot,
    resolveCardTitle,
  } = props;

  // P0 高危/安全优先零图表硬锁
  const isLockedHighRisk = Boolean(
    highRisk ||
      preview?.high_risk_active ||
      preview?.show_support_first ||
      preview?.commerce_suppression?.suppressed ||
      report?.high_risk_active ||
      report?.show_support_first ||
      report?.safety?.show_support_first,
  );
  const { isQuietLocked: isMotionLocked } = useQuietSafetyMotion(isLockedHighRisk);

  const heroCardRef = useRef<HTMLDivElement | null>(null);
  const heroInkRef = useRef<InkParticleCanvasHandle | null>(null);
  const periodSectionRef = useRef<HTMLElement | null>(null);
  const periodInkRef = useRef<InkParticleCanvasHandle | null>(null);

  const periodSeries = report?.period_series || report?.calendar_heatmap || null;
  const periodDays = useMemo(() => (Array.isArray(periodSeries?.days) ? periodSeries.days : []), [periodSeries]);

  const defaultSelectedIdx = useMemo(() => {
    for (let i = periodDays.length - 1; i >= 0; i -= 1) {
      const d = periodDays[i];
      if ((d.count || 0) > 0 || isFiniteNum(d.median_intensity)) return i;
    }
    return -1;
  }, [periodDays]);

  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(defaultSelectedIdx);
  const [daySlipRevealTick, setDaySlipRevealTick] = useState<number>(0);
  const [activeSlotKey, setActiveSlotKey] = useState<string>("");
  const [factorViewMode, setFactorViewMode] = useState<"overlay" | "curtain">("overlay");

  useEffect(() => {
    setSelectedDayIdx(defaultSelectedIdx);
  }, [defaultSelectedIdx, windowDays, report?.window?.start, report?.window?.end]);

  const triggerInkAt = (
    container: HTMLElement | null,
    handle: InkParticleCanvasHandle | null,
    targetEl?: Element | null,
    fallback: InkParticleOrigin = { x: 0.5, y: 0.45 },
  ) => {
    if (isLockedHighRisk || isMotionLocked || !handle) return;
    let origin: InkParticleOrigin = fallback;
    if (container && targetEl) {
      const cRect = container.getBoundingClientRect();
      const tRect = targetEl.getBoundingClientRect();
      if (cRect.width > 0 && cRect.height > 0) {
        origin = {
          x: Math.max(0.08, Math.min(0.92, (tRect.left + tRect.width / 2 - cRect.left) / cRect.width)),
          y: Math.max(0.08, Math.min(0.92, (tRect.top + tRect.height / 2 - cRect.top) / cRect.height)),
        };
      }
    }
    handle.trigger({ kind: "ink-bloom", origin });
  };

  const handleSelectPeriodDay = (idx: number, targetEl?: Element | null) => {
    setSelectedDayIdx(idx);
    setDaySlipRevealTick((n) => n + 1);
    triggerInkAt(periodSectionRef.current, periodInkRef.current, targetEl, { x: 0.5, y: 0.56 });
  };

  const handleWindowSwitch = (days: DeepReportWindowDays, targetEl?: Element | null) => {
    if (days !== windowDays) {
      triggerInkAt(heroCardRef.current, heroInkRef.current, targetEl, { x: 0.78, y: 0.28 });
      onChangeWindowDays(days);
    }
  };

  const curveGeometry = useMemo(
    () => (periodDays.length > 0 ? buildCurveGeometry(periodDays, windowDays) : null),
    [periodDays, windowDays],
  );

  const selectedDay =
    selectedDayIdx >= 0 && selectedDayIdx < periodDays.length ? periodDays[selectedDayIdx] : null;

  const hourlySlots = useMemo(() => {
    const rawSlots = report?.hourly_drain_profile?.slots;
    if (!report?.hourly_drain_profile?.available || !Array.isArray(rawSlots) || rawSlots.length === 0) {
      return [];
    }
    const byKey = new Map(rawSlots.map((s) => [s.slot, s]));
    const rows = SLOT_SPECS.map((spec) => {
      const hit = byKey.get(spec.key);
      const count = hit?.count || 0;
      const drainScore = isFiniteNum(hit?.drain_score) ? Math.max(0, Number(hit.drain_score)) : 0;
      const median = isFiniteNum(hit?.median_intensity) ? Number(hit.median_intensity) : null;
      const scene = hit?.top_scene && isCleanScene(hit.top_scene) ? formatScene(hit.top_scene, "") : "";
      return {
        ...spec,
        count,
        drainScore,
        median,
        scene,
      };
    });
    const maxDrain = Math.max(1, ...rows.map((r) => r.drainScore));
    const peakDrain = Math.max(0, ...rows.map((r) => r.drainScore));
    return rows.map((r) => {
      const pct = r.count === 0 ? 0 : r.drainScore === 0 ? 8 : Math.max(10, Math.min(100, Math.round((r.drainScore / maxDrain) * 100)));
      const tone =
        r.count === 0
          ? "empty"
          : r.median !== null && r.median >= 7
            ? "high"
            : r.median !== null && r.median >= 4
              ? "mid"
              : "calm";
      return {
        ...r,
        pct,
        tone,
        isPeak: peakDrain > 0 && r.drainScore === peakDrain,
      };
    });
  }, [report?.hourly_drain_profile]);

  const defaultDrainSlotKey = useMemo(() => {
    const peak = hourlySlots.find((s) => s.isPeak && s.count > 0);
    if (peak) return peak.key;
    const firstActive = hourlySlots.find((s) => s.count > 0);
    return firstActive ? firstActive.key : "";
  }, [hourlySlots]);

  useEffect(() => {
    setActiveSlotKey(defaultDrainSlotKey);
  }, [defaultDrainSlotKey, windowDays, report?.window?.start, report?.window?.end]);

  const effectiveSlotKey = activeSlotKey || defaultDrainSlotKey;

  const fiveFactorView = useMemo(() => {
    const pm = report?.pattern_map;
    const prevCmp = report?.previous_period_comparison;
    const rawProfile = Array.isArray(pm?.five_factor_profile) ? pm.five_factor_profile : [];
    const available = Boolean(
      pm && pm.five_factor_available !== false && rawProfile.length > 0 && rawProfile.some((item) => item.available !== false),
    );
    const prevCountOk =
      prevCmp?.previous_record_count === undefined ||
      (isFiniteNum(prevCmp.previous_record_count) && Number(prevCmp.previous_record_count) >= 3);
    const hasComparison = Boolean(
      prevCmp?.available &&
        prevCountOk &&
        Array.isArray(prevCmp.factor_deltas) &&
        prevCmp.factor_deltas.length > 0,
    );
    const cmpDays = prevCmp?.window_days || windowDays;
    const deltaByCode = new Map(
      (prevCmp?.factor_deltas || []).map((d) => [d.code, d]),
    );
    const items = available
      ? rawProfile.map((item) => {
          const label = sanitizeText(item.label) || FACTOR_PLAIN_LABELS[item.code] || "日常压力维度";
          const delta = deltaByCode.get(item.code);
          const currentPct = Math.max(
            0,
            Math.min(100, Math.round(isFiniteNum(delta?.current_pct) ? Number(delta.current_pct) : (item.relative_share || 0) * 100)),
          );
          const previousPct =
            hasComparison && isFiniteNum(delta?.previous_pct)
              ? Math.max(0, Math.min(100, Math.round(Number(delta.previous_pct))))
              : null;
          const deltaPct = hasComparison && isFiniteNum(delta?.delta_pct) ? Math.round(Number(delta.delta_pct)) : null;
          return {
            code: item.code,
            label,
            currentPct,
            previousPct,
            deltaPct,
            tone: currentPct >= 28 ? "high" : currentPct >= 16 ? "mid" : "low",
          };
        })
      : [];

    let summaryText = "";
    if (hasComparison && prevCmp) {
      if (isFiniteNum(prevCmp.median_delta)) {
        const d = Number(prevCmp.median_delta);
        if (d === 0) summaryText = `与上一个 ${cmpDays} 天相比，整体情绪温度中位数持平`;
        else if (d < 0) summaryText = `与上一个 ${cmpDays} 天相比，整体情绪温度中位数下降 ${Math.abs(d)} 分`;
        else summaryText = `与上一个 ${cmpDays} 天相比，整体情绪温度中位数上升 ${d} 分`;
      } else {
        summaryText = `已叠加上一个 ${cmpDays} 天的虚线参考锚标`;
      }
    }

    return {
      available,
      reason: sanitizeText(pm?.five_factor_reason) || "有效记录满 3 条后点亮五维压力分布，避免单次波动以偏概全。",
      hasComparison,
      cmpDays,
      comparisonReason: sanitizeText(prevCmp?.reason) || `当前与上一个 ${windowDays} 天均满 3 条记录后，将解锁双期对照与前后拉幕。`,
      summaryText,
      items,
      boundaryNotice:
        sanitizeText(pm?.mapping_transparency?.boundary_notice) ||
        `本图谱基于近 ${windowDays} 天日常记录按透明权重生成，不合并不同量尺为单一总分，不划分父母类型，不构成心理评估结论。`,
    };
  }, [report?.pattern_map, report?.previous_period_comparison, windowDays]);

  useEffect(() => {
    if (!fiveFactorView.hasComparison && factorViewMode !== "overlay") {
      setFactorViewMode("overlay");
    }
  }, [fiveFactorView.hasComparison, factorViewMode]);

  const reflectionView = useMemo(() => {
    const sum = report?.workshop_reflection_summary;
    const pm = report?.pattern_map;
    const rawTopCards =
      Array.isArray(sum?.top_effective_cards) && sum.top_effective_cards.length > 0
        ? sum.top_effective_cards
        : pm?.protective_strengths?.top_cooling_cards || [];

    const topCards = rawTopCards.slice(0, 3).map((item) => ({
      cardId: item.card_id,
      title: resolveCardTitle(item.card_id, sanitizeText(item.title)),
      dropText: formatCoolingDrop(Number(item.median_drop || 0), Number(item.practice_count || 0)),
      medianDrop: Number(item.median_drop || 0),
    }));

    const workshops: Array<{
      key: string;
      workshopParam: string;
      title: string;
      sealLabel: string;
      countBadge: string;
      detail: string;
    }> = [];
    if (sum?.pie_shift?.available) {
      const p = sum.pie_shift;
      workshops.push({
        key: "pie",
        workshopParam: "pie",
        title: "自我价值饼图",
        sealLabel: "已留快照",
        countBadge: `${Math.max(1, p.snapshot_count || 1)} 次快照`,
        detail:
          p.snapshot_count >= 2
            ? `已留存 ${p.snapshot_count} 次快照，从「${sanitizeText(p.earliest_summary)}」转向「${sanitizeText(p.latest_summary)}」`
            : `当下与想松动的重心：${sanitizeText(p.earliest_summary)} → ${sanitizeText(p.latest_summary)}`,
      });
    }
    if (sum?.experiment_evidence?.available) {
      const e = sum.experiment_evidence;
      const dropStr = isFiniteNum(e.avg_severity_drop)
        ? Number(e.avg_severity_drop) > 0
          ? `，担忧度平均降 ${e.avg_severity_drop} 分`
          : Number(e.avg_severity_drop) < 0
            ? `，担忧度平均升 ${Math.abs(Number(e.avg_severity_drop))} 分`
            : "，担忧度整体持平"
        : "";
      workshops.push({
        key: "experiment",
        workshopParam: "experiment",
        title: "微瑕实验对照尺",
        sealLabel: "实测留痕",
        countBadge: `完成 ${e.completed_count} 次`,
        detail: `已完成 ${e.completed_count} 次${e.pending_count > 0 ? `，待补记 ${e.pending_count} 次` : ""}${dropStr}`,
      });
    }
    if (sum?.referee_volume_trend?.available) {
      const r = sum.referee_volume_trend;
      const volText = isFiniteNum(r.latest_volume) ? `，最近音量 ${r.latest_volume} / 10` : "";
      const avgText = isFiniteNum(r.avg_volume) ? `（均值 ${r.avg_volume}）` : "";
      const replyText = r.latest_reply ? `。最近回应：${sanitizeText(r.latest_reply)}` : "";
      workshops.push({
        key: "referee",
        workshopParam: "referee",
        title: "内在裁判调音台",
        sealLabel: "已调音量",
        countBadge: `改写 ${r.count} 次`,
        detail: `已改写 ${r.count} 次${volText}${avgText}${replyText}`,
      });
    }
    if (sum?.rule_summary?.available) {
      const u = sum.rule_summary;
      const latestText = u.latest_guide ? `。最近弹性指引：${sanitizeText(u.latest_guide)}` : "";
      workshops.push({
        key: "rule",
        workshopParam: "rule",
        title: "规则松动与三层拆解",
        sealLabel: "已松规条",
        countBadge: `记录 ${u.total_count} 次`,
        detail: `共记录 ${u.total_count} 次（弹性指引 ${u.guide_count} 次，失误拆解 ${u.error_layer_count} 次）${latestText}`,
      });
    }
    if (sum?.bedtime_summary?.available) {
      const b = sum.bedtime_summary;
      const steady = b.recent_steady_things?.length ? `。近晚稳住的小事：${sanitizeText(b.recent_steady_things[0])}` : "";
      workshops.push({
        key: "bedtime",
        workshopParam: "bedtime",
        title: "睡前 90 秒合上今天",
        sealLabel: "已合今天",
        countBadge: `收尾 ${b.total_count} 晚`,
        detail: `已收尾 ${b.total_count} 晚（收进明早抽屉 ${b.drawer_put_count} 次，次晨回看 ${b.morning_checked_count} 次）${steady}`,
      });
    }
    if (sum?.prevention_summary?.available) {
      const pv = sum.prevention_summary;
      if (pv.comparison_count > 0) {
        workshops.push({
          key: "compare",
          workshopParam: "compare",
          title: "刷群 60 秒降温断比较",
          sealLabel: "已断比较",
          countBadge: `记录 ${pv.comparison_count} 次`,
          detail: `已记录 ${pv.comparison_count} 次${isFiniteNum(pv.comparison_avg_drop) ? `，平均降温 ${pv.comparison_avg_drop} 分` : ""}`,
        });
      }
      if (pv.handoff_count > 0) {
        workshops.push({
          key: "handoff",
          workshopParam: "handoff",
          title: "低风险放手分工小约定",
          sealLabel: "已留分工",
          countBadge: `约定 ${pv.handoff_count} 次`,
          detail: `已约定 ${pv.handoff_count} 次，守住底线或得空休息 ${pv.handoff_worked_count} 次`,
        });
      }
      if (pv.comparison_count === 0 && pv.handoff_count === 0 && pv.total_count > 0) {
        workshops.push({
          key: "compare",
          workshopParam: "compare",
          title: "刷群与分工预案",
          sealLabel: "已沉淀",
          countBadge: `${pv.total_count} 条记录`,
          detail: `已沉淀 ${pv.total_count} 条练习记录`,
        });
      }
    }
    if (sum?.repair_summary?.available) {
      const rp = sum.repair_summary;
      const sent = rp.latest_sentence ? `。最近一句：${sanitizeText(rp.latest_sentence)}` : "";
      workshops.push({
        key: "repair",
        workshopParam: "repair",
        title: "失控后 3 步去羞耻修复",
        sealLabel: "已做修复",
        countBadge: `修复 ${rp.total_count} 次`,
        detail: `已记录 ${rp.total_count} 次修复（暖意或止责 ${rp.warmth_count} 次）${sent}`,
      });
    }

    const sc = sum?.self_check_diff;
    const easedTiles = sc?.available ? (sc.eased_tiles || []).map(sanitizeText).filter(Boolean) : [];
    const newTiles = sc?.available ? (sc.new_tiles || []).map(sanitizeText).filter(Boolean) : [];
    const steadyTiles = sc?.available ? (sc.steady_tiles || []).map(sanitizeText).filter(Boolean) : [];
    const hasSelfCheckDiff = Boolean(easedTiles.length || newTiles.length || steadyTiles.length);

    let scales: Array<{
      key: string;
      title: string;
      previousScore: number;
      latestScore: number;
      daysApart: number;
      directionLabel: string;
      delta: number;
    }> = [];

    if (sum?.assessment_longitudinal_diff?.available && Array.isArray(sum.assessment_longitudinal_diff.scales)) {
      scales = sum.assessment_longitudinal_diff.scales.map((s, idx) => ({
        key: `scale-${idx}-${s.worksheet_id}`,
        title: formatWorksheetTitle(s.worksheet_id, s.scale_title),
        previousScore: s.previous_score,
        latestScore: s.latest_score,
        daysApart: s.days_apart,
        directionLabel: sanitizeText(s.direction_label) || "分数对照",
        delta: s.delta,
      }));
    } else if (
      report?.sections?.worksheet_compare?.available &&
      isFiniteNum(report.sections.worksheet_compare.earliest_score) &&
      isFiniteNum(report.sections.worksheet_compare.latest_score)
    ) {
      const wc = report.sections.worksheet_compare;
      const d = Number(wc.latest_score) - Number(wc.earliest_score);
      scales = [
        {
          key: `wc-${wc.worksheet_id || "primary"}`,
          title: formatWorksheetTitle(wc.worksheet_id, wc.worksheet_title),
          previousScore: Number(wc.earliest_score),
          latestScore: Number(wc.latest_score),
          daysApart: wc.days_apart || 14,
          directionLabel: d > 0 ? "分数上升" : d < 0 ? "分数下降" : "分数持平",
          delta: d,
        },
      ];
    }

    const strengths = (pm?.protective_strengths?.already_doing_well || []).map(sanitizeText).filter(Boolean);

    return {
      topCards,
      workshops,
      hasSelfCheckDiff,
      easedTiles,
      newTiles,
      steadyTiles,
      scales,
      strengths,
    };
  }, [report?.workshop_reflection_summary, report?.pattern_map, report?.sections?.worksheet_compare, resolveCardTitle]);

  // P0 高危态严格纯白零图表零粒子硬锁：仅展示静默安全支持与 DK-09 四官方热线
  if (isLockedHighRisk) {
    const supportCopy =
      sanitizeText(report?.sections?.support?.message) ||
      sanitizeText(report?.support_message) ||
      sanitizeText(preview?.support_message) ||
      "这份记录里有需要优先照顾自己的信号。此刻已自动收起全部模式图表、趋势曲线与常规练习推荐，请先联系身边可信赖的人、当地紧急服务或线下专业机构，其余内容等状态更安稳时再回看。";
    return (
      <section
        className="cp-grw-section-stack"
        data-quiet-safety="true"
        aria-label="安全优先支持提示"
      >
        <div className="cp-grw-safety-lock s17-pmap-quiet-lock" role="alert">
          <span className="cp-grw-safety-kicker">安全优先模式</span>
          <h3 className="cp-grw-safety-title">此刻先照顾好眼下的安全与休息</h3>
          <p className="cp-grw-safety-copy">{supportCopy}</p>
          <div className="cp-grw-hotline-grid" aria-label="官方求助热线">
            {DK09_OFFICIAL_HOTLINES.map((line) => (
              <div key={line.number} className="cp-grw-hotline-card">
                <span className="cp-grw-hotline-name">{line.name}</span>
                <strong className="cp-grw-hotline-num cp-tabular-nums">{line.number}</strong>
                <span className="cp-help">{line.note}</span>
              </div>
            ))}
          </div>
          <div className="cp-row">
            <AppLink className="cp-btn cp-btn-danger" to="/emergency">
              前往完整紧急求助指引
            </AppLink>
          </div>
        </div>
      </section>
    );
  }

  if (!enabled) {
    return (
      <section className="cp-stack" aria-label="个人养育压力模式图谱">
        <div className="cp-grw-card cp-grw-card--warm">
          <h3>模式图谱服务暂未开启</h3>
          <p className="cp-copy-soft">
            当前环境暂未开启多周期模式图谱服务。你仍可随时使用「看见变化」「28 天个人基线」与「周度复盘」，或先浏览一份脱敏模式图谱样张。
          </p>
          <div>
            <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
              查看模式图谱样张
            </AppLink>
          </div>
        </div>
      </section>
    );
  }

  const recordCount = preview?.record_count ?? 0;
  const threshold = preview?.threshold ?? (windowDays === 7 ? 1 : 3);
  const initialThreshold = preview?.initial_threshold ?? 3;
  const deepenedThreshold = preview?.deepened_threshold ?? 7;
  const stage =
    preview?.unlock_stage ||
    (recordCount >= deepenedThreshold
      ? "deepened"
      : recordCount >= initialThreshold
        ? "initial_preview"
        : windowDays === 7 && recordCount >= 1
          ? "quick_trend"
          : "locked");

  const effectivePaymentReady =
    paymentReady !== undefined
      ? paymentReady
      : preview?.payment_ready !== undefined
        ? preview.payment_ready
        : Boolean(preview?.commerce_enabled);

  const stageBadgeText =
    stage === "deepened"
      ? `深化版已就绪（近 ${windowDays} 天 ${recordCount} 条）`
      : stage === "initial_preview"
        ? `初版已点亮（深化进度 ${recordCount} / ${deepenedThreshold} 条）`
        : stage === "quick_trend"
          ? `7 天速览可用（${recordCount} / ${initialThreshold} 条点亮五维）`
          : `进度 ${recordCount} / ${threshold} 条`;

  const progressMax =
    stage === "locked"
      ? Math.max(1, threshold)
      : stage === "quick_trend"
        ? Math.max(1, initialThreshold)
        : Math.max(1, deepenedThreshold);
  const progressVal = Math.min(recordCount, progressMax);

  const sectionLabel = (secKey: string) => {
    const raw = preview?.section_labels?.[secKey] || SECTION_FALLBACK_LABELS[secKey] || "规律线索";
    return sanitizeText(raw);
  };

  const validSceneWords = (report?.sections?.scene_words?.items || []).filter((item) => isCleanScene(item.scene));
  const validOwnWords = Object.entries(report?.sections?.own_words?.by_scene || {}).filter(([sc, lines]) => isCleanScene(sc) && Array.isArray(lines) && lines.length > 0);
  const microRoute = report?.pattern_map?.two_week_micro_route;
  const hasMicroRoute = Boolean(microRoute?.week_1?.micro_action || microRoute?.week_2?.micro_action);

  const calendarMode = windowDays === 7 ? "week" : windowDays === 90 ? "quarter" : "month";

  return (
    <section
      className="cp-grw-section-stack"
      data-quiet-safety={isMotionLocked ? "true" : undefined}
      aria-label="个人养育压力模式图谱"
    >
      {/* 顶部三周期切换胶囊与状态摘要 */}
      <div ref={heroCardRef} className="cp-grw-card cp-grw-card--accent cp-pm-hero s17-pmap-ink-host">
        {!isMotionLocked ? (
          <InkParticleCanvas ref={heroInkRef} quietSafetyMode={isLockedHighRisk} />
        ) : null}
        <div className="cp-pm-header-row">
          <div className="cp-stack-xs">
            <h3>个人养育压力模式图谱</h3>
            <p className="cp-help cp-copy-flush">
              {windowDays === 7
                ? "近 7 天基础速览免费开放，满 1 条记录即可绘出每日曲线与耗电时段；满 3 条点亮五维结构。"
                : `近 ${windowDays} 天满 ${initialThreshold} 条记录点亮初版图谱，满 ${deepenedThreshold} 条升级深化版；仅作自我观察，不作心理诊断。`}
            </p>
          </div>
          <div className="cp-pm-window-seg s17-pmap-ribbon" role="group" aria-label="切换模式图谱统计周期">
            {WINDOW_OPTIONS.map((opt) => {
              const active = windowDays === opt.days;
              return (
                <button
                  key={opt.days}
                  type="button"
                  className={`cp-pm-window-btn s17-pmap-ribbon-btn${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={(event) => handleWindowSwitch(opt.days, event.currentTarget)}
                >
                  <span className="cp-pm-window-main">{opt.label}</span>
                  <span className="cp-pm-window-sub">{opt.sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        {loading && !preview && !report ? (
          <p className="cp-help cp-copy-flush" aria-live="polite">
            正在整理近 {windowDays} 天记录轨迹与模式线索…
          </p>
        ) : null}

        {preview ? (
          <>
            <div className="cp-row-between">
              <span className="cp-grw-tag cp-tabular-nums">{stageBadgeText}</span>
              <span className="cp-help">
                {preview.commerce_enabled && !preview.entitled
                  ? effectivePaymentReady
                    ? "7 天基础速览免费，当前窗口需对应权益"
                    : "7 天基础速览免费，当前未开启付费，可直接切至近 7 天查看"
                  : "当前免费开放使用，不收费"}
              </span>
            </div>

            <progress className="cp-grw-progress" value={progressVal} max={progressMax} />

            {preview.sections_available.length > 0 ? (
              <div className="cp-row cp-row-tight">
                <span className="cp-help">当前已点亮维度：</span>
                {preview.sections_available.map((sec) => (
                  <span key={sec} className="cp-grw-tag cp-grw-tag--muted">
                    {sectionLabel(sec)}
                  </span>
                ))}
              </div>
            ) : null}

            <div className="cp-row">
              {!preview.eligible ? (
                <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/diary">
                  再添 {Math.max(1, threshold - recordCount)} 条记录点亮近 {windowDays} 天图谱，去记一件事
                </AppLink>
              ) : preview.commerce_enabled && !preview.entitled ? (
                <>
                  {windowDays !== 7 ? (
                    <button
                      type="button"
                      className="cp-btn cp-btn-primary cp-btn-sm"
                      onClick={() => onChangeWindowDays(7)}
                    >
                      切换到近 7 天基础速览（免费）
                    </button>
                  ) : null}
                  <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/h5/checkout">
                    查看模式图谱样张
                  </AppLink>
                </>
              ) : (
                <button
                  type="button"
                  className="cp-btn cp-btn-primary cp-btn-sm"
                  disabled={generating}
                  onClick={onGenerate}
                >
                  {generating
                    ? `正在整理近 ${windowDays} 天图谱…`
                    : report
                      ? `刷新今日近 ${windowDays} 天快照`
                      : `一键生成近 ${windowDays} 天模式图谱`}
                </button>
              )}
              <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/h5/checkout">
                查看脱敏样张
              </AppLink>
            </div>
          </>
        ) : null}

        {entitlementRequired ? (
          <div className="cp-grw-warm-note" role="status">
            <span className="cp-grw-warm-kicker">窗口访问说明</span>
            <p className="cp-copy-soft cp-copy-flush">
              {effectivePaymentReady
                ? `近 ${windowDays} 天扩展视图需要对应权益，你也可以先免费查看近 7 天基础速览，或浏览脱敏模式图谱样张。`
                : `当前未开启付费购买通道，近 ${windowDays} 天扩展视图暂不收费开放；你可以立即切换到近 7 天基础速览免费查看个人记录轨迹。`}
            </p>
            {windowDays !== 7 ? (
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => onChangeWindowDays(7)}
                >
                  立即查看近 7 天基础速览
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {message ? (
          <p className="cp-help cp-copy-success cp-copy-flush" role="status">
            {message}
          </p>
        ) : null}
      </div>

      {/* 4 组轻盈手账风模式可视化 */}
      {report ? (
        <div className="cp-grw-section-stack">
          <div className="cp-row-between">
            <strong className="cp-tabular-nums">
              统计周期：{report.window.start} 至 {report.window.end}（近 {report.window_days || windowDays} 天，共{" "}
              {report.eligibility.records} 条有效记录）
            </strong>
            {(report.plan_seed?.card_ids?.length ?? 0) > 0 ? (
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={onImportSeedCards}
              >
                将合拍卡片加入手边工具台
              </button>
            ) : null}
          </div>

          {/* 图谱 1：period_series 情绪温度曲线（保留 0 分平静基线）+ 日历热力格点击墨晕下钻 */}
          <section
            ref={periodSectionRef}
            className="cp-grw-panel cp-pm-section s17-pmap-ink-host"
            aria-label="情绪温度曲线与日历热力格"
          >
            {!isMotionLocked ? (
              <InkParticleCanvas ref={periodInkRef} quietSafetyMode={isLockedHighRisk} />
            ) : null}
            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <h4>情绪温度曲线与每日留痕</h4>
                <span className="cp-help">
                  0 分平静以青瓷实心小点单列，不与空白日混同；轻点曲线墨点或日期格可展开当日纸签
                </span>
              </div>
              <div className="cp-pm-legend" aria-hidden="true">
                <span className="cp-pm-legend-item">
                  <i className="cp-pm-swatch s17-pmap-swatch--zero" />
                  0 分平静
                </span>
                <span className="cp-pm-legend-item">
                  <i className="cp-pm-swatch cp-pm-swatch--calm" />
                  1–3 平稳
                </span>
                <span className="cp-pm-legend-item">
                  <i className="cp-pm-swatch cp-pm-swatch--mid" />
                  4–6 起伏
                </span>
                <span className="cp-pm-legend-item">
                  <i className="cp-pm-swatch cp-pm-swatch--high" />
                  7–10 紧绷
                </span>
              </div>
            </div>

            {periodSeries?.available && periodDays.length > 0 && curveGeometry ? (
              <div className="cp-stack-sm">
                <div className="cp-pm-chart-surface">
                  <svg
                    className="cp-pm-curve-svg"
                    viewBox={`0 0 ${curveGeometry.width} ${curveGeometry.height}`}
                    role="img"
                    aria-label={`近 ${windowDays} 天情绪温度轨迹图，纵轴 0 到 10 分，0 分为平静基线`}
                  >
                    <defs>
                      <linearGradient id={`cpPmRibbon-${windowDays}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--cp-primary)" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="var(--cp-primary)" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>
                    {[10, 5, 0].map((tick) => {
                      const y = curveGeometry.padTop + ((10 - tick) / 10) * curveGeometry.usableH;
                      return (
                        <g key={`pm-tick-${tick}`}>
                          <line
                            x1={curveGeometry.padLeft}
                            y1={y}
                            x2={curveGeometry.width - curveGeometry.padRight}
                            y2={y}
                            stroke={tick === 0 ? "var(--cp-border-strong)" : "var(--cp-line)"}
                            strokeWidth={tick === 0 ? "1.2" : "1"}
                            strokeDasharray={tick === 0 ? undefined : "3 3"}
                          />
                          <text x="6" y={y + 4} fontSize="10.5" fill="var(--cp-muted)">
                            {tick === 0 ? "0 平静" : String(tick)}
                          </text>
                        </g>
                      );
                    })}

                    {curveGeometry.areaPath ? (
                      <path d={curveGeometry.areaPath} fill={`url(#cpPmRibbon-${windowDays})`} />
                    ) : null}

                    {curveGeometry.nodes.map((node) =>
                      node.max > node.min ? (
                        <line
                          key={`range-${node.primaryDayIndex}`}
                          x1={node.x}
                          y1={node.yMax}
                          x2={node.x}
                          y2={node.yMin}
                          stroke="var(--cp-teal-wash)"
                          strokeWidth="6"
                          strokeLinecap="round"
                        />
                      ) : null,
                    )}

                    {curveGeometry.nodes.length > 1 ? (
                      <path
                        d={curveGeometry.linePath}
                        fill="none"
                        stroke="var(--cp-primary)"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : null}

                    {curveGeometry.nodes.map((node) => {
                      const active = node.primaryDayIndex === selectedDayIdx;
                      const isZeroCalm = node.median === 0;
                      const strokeTone = node.median >= 7 ? "var(--cp-warm-ink)" : "var(--cp-primary)";
                      const fillTone = isZeroCalm ? "var(--cp-teal-wash)" : "var(--cp-surface)";
                      return (
                        <g
                          key={`pt-${node.primaryDayIndex}`}
                          className={`cp-pm-node s17-pmap-node${active ? " is-selected" : ""}`}
                          role="button"
                          tabIndex={0}
                          aria-label={`${node.label} ${isZeroCalm ? "0 分平静" : `${node.median} 分`}，点击展开当日摘要`}
                          onClick={(event) => handleSelectPeriodDay(node.primaryDayIndex, event.currentTarget)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              handleSelectPeriodDay(node.primaryDayIndex, event.currentTarget);
                            }
                          }}
                        >
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r="12"
                            fill="transparent"
                            className="s17-pmap-node-hit"
                          />
                          {active || isZeroCalm ? (
                            <circle
                              cx={node.x}
                              cy={node.y}
                              r={active ? "10.5" : "7.5"}
                              fill="var(--cp-primary)"
                              fillOpacity={active ? "0.15" : "0.09"}
                            />
                          ) : null}
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={active ? "5.4" : isZeroCalm ? "4.6" : "4"}
                            fill={fillTone}
                            stroke={strokeTone}
                            strokeWidth={active ? "2.5" : "2"}
                            className="s17-pmap-node-dot"
                          />
                        </g>
                      );
                    })}

                    {curveGeometry.xAxisLabels.map((lbl, idx) => (
                      <text
                        key={`x-${idx}-${lbl.label}`}
                        x={lbl.x}
                        y={curveGeometry.height - 8}
                        textAnchor="middle"
                        fontSize="10.5"
                        fill="var(--cp-muted)"
                      >
                        {lbl.label}
                      </text>
                    ))}
                  </svg>
                </div>

                {/* 日历热力格矩阵 */}
                <div
                  className={`cp-pm-cal-grid cp-pm-cal-grid--${calendarMode}`}
                  role="listbox"
                  aria-label={`近 ${windowDays} 天情绪日历热力格`}
                >
                  {periodDays.map((day, idx) => {
                    const hasData = (day.count || 0) > 0 || isFiniteNum(day.median_intensity);
                    const tone = tempTone(day.median_intensity, hasData);
                    const active = idx === selectedDayIdx;
                    return (
                      <button
                        key={day.date || `day-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        disabled={!hasData}
                        className={`cp-pm-cal-cell cp-pm-cal-cell--${tone} s17-pmap-cal-cell${active ? " is-selected" : ""}`}
                        title={`${day.date} ${formatTempLabel(day.median_intensity)}`}
                        onClick={(event) => {
                          if (hasData) handleSelectPeriodDay(idx, event.currentTarget);
                        }}
                      >
                        {calendarMode !== "quarter" ? (
                          <span className="cp-pm-cal-date cp-tabular-nums">
                            {calendarMode === "week" ? formatSlashDate(day.date) : formatDayNum(day.date, idx)}
                          </span>
                        ) : null}
                        {tone === "zero" ? (
                          <span className="s17-pmap-zero-dot" aria-hidden="true" />
                        ) : calendarMode === "week" && isFiniteNum(day.median_intensity) ? (
                          <span className="cp-pm-cal-score cp-tabular-nums">{day.median_intensity}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {/* 点击下钻当日宣纸便签 */}
                {selectedDay && ((selectedDay.count || 0) > 0 || isFiniteNum(selectedDay.median_intensity)) ? (
                  <div
                    key={`day-slip-${selectedDay.date}-${daySlipRevealTick}`}
                    className={`cp-pm-day-drawer s17-pmap-day-slip${!isMotionLocked ? " s17-pmap-slip-unfold" : ""}`}
                    aria-live="polite"
                  >
                    <div className="cp-row-between">
                      <div className="cp-row cp-row-tight">
                        <strong>{formatMonthDayCn(selectedDay.date)}</strong>
                        <span className="cp-grw-tag cp-tabular-nums">
                          {formatTempLabel(selectedDay.median_intensity)}
                        </span>
                        <span className="cp-help cp-tabular-nums">共 {selectedDay.count} 条记录</span>
                      </div>
                      <div className="cp-row cp-row-tight">
                        {selectedDay.top_scene && isCleanScene(selectedDay.top_scene) ? (
                          <span className="cp-grw-tag cp-grw-tag--warm">
                            高频场景：{formatScene(selectedDay.top_scene)}
                          </span>
                        ) : null}
                        <InkStampSeal
                          label={
                            isFiniteNum(selectedDay.median_intensity) && Number(selectedDay.median_intensity) === 0
                              ? "0分平静"
                              : "当日手账"
                          }
                          tone="celadon"
                          size="sm"
                          quietSafetyMode={isLockedHighRisk}
                        />
                      </div>
                    </div>
                    {Array.isArray(selectedDay.records_preview) && selectedDay.records_preview.length > 0 ? (
                      <div className="cp-pm-day-records">
                        {selectedDay.records_preview.slice(0, 3).map((rec, rIdx) => (
                          <div key={rec.id || `rec-${rIdx}`} className="cp-pm-day-rec-row">
                            <div className="cp-row cp-row-tight">
                              <span className="cp-pm-slot-pill">
                                {SLOT_SHORT_MAP[rec.slot] || "日常"}
                              </span>
                              <strong>{formatScene(rec.scene, "日常温度快记")}</strong>
                              {isFiniteNum(rec.intensity) ? (
                                <span className="cp-help cp-tabular-nums">
                                  {Number(rec.intensity) === 0 ? "0 分平静" : `${rec.intensity} 分`}
                                </span>
                              ) : null}
                            </div>
                            {rec.summary ? (
                              <p className="cp-copy-soft cp-copy-flush">{sanitizeText(rec.summary)}</p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="cp-help cp-copy-flush">当日已留存温度与练习记录。</p>
                    )}
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="cp-help cp-copy-flush">
                近 {windowDays} 天记录积累后，这里会自动绘出每日温度轨迹与可点击日历格。
              </p>
            )}
          </section>

          {/* 图谱 2 & 图谱 3 双栏对照 */}
          <div className="cp-grw-grid-2">
            {/* 图谱 2：hourly_drain_profile 24 小时 × 5 时段耗电轴（一键交接如果-就锚点） */}
            <section className="cp-grw-panel cp-pm-section" aria-label="24 小时五时段耗电分布">
              <div className="cp-stack-xs">
                <h4>一日 5 时段耗电轴</h4>
                <span className="cp-help">轻点任意有记录的时段，可直接去能力工具台预填一条如果-就锚点</span>
              </div>

              {hourlySlots.length > 0 ? (
                <div className="cp-stack-sm">
                  {/* 24 小时分段密度带 */}
                  <div className="cp-pm-dayband" aria-hidden="true">
                    {hourlySlots.map((slot) => (
                      <div
                        key={`band-${slot.key}`}
                        className={`cp-pm-dayband-seg cp-pm-dayband-seg--${slot.tone}${slot.isPeak ? " is-peak" : ""}${effectiveSlotKey === slot.key ? " is-focused" : ""}`}
                        style={{ flexGrow: slot.spanHours }}
                        title={`${slot.label} ${slot.hours}`}
                      />
                    ))}
                  </div>
                  <div className="cp-pm-dayband-ticks cp-tabular-nums" aria-hidden="true">
                    <span>06:00</span>
                    <span>09:00</span>
                    <span>17:00</span>
                    <span>20:00</span>
                    <span>23:00</span>
                  </div>

                  {/* 5 时段细刻耗电条 + 一键交接如果-就锚点 */}
                  <div className="cp-pm-slot-list">
                    {hourlySlots.map((slot) => {
                      const hasCount = slot.count > 0;
                      const isFocused = hasCount && effectiveSlotKey === slot.key;
                      const handoffUrl = `/companion/growth?tab=plan&prefill_slot=${encodeURIComponent(slot.key)}${slot.scene ? `&prefill_scene=${encodeURIComponent(slot.scene.slice(0, 18))}` : ""}`;
                      return (
                        <div
                          key={slot.key}
                          className={`cp-pm-slot-row s17-pmap-slot-card${hasCount ? " is-clickable" : ""}${isFocused ? " is-focused" : ""}`}
                        >
                          <button
                            type="button"
                            className="s17-pmap-slot-trigger"
                            disabled={!hasCount}
                            aria-expanded={isFocused}
                            onClick={() => {
                              if (hasCount) setActiveSlotKey(slot.key);
                            }}
                          >
                            <div className="cp-pm-slot-head">
                              <div className="cp-row cp-row-tight">
                                <strong>{slot.label}</strong>
                                <span className="cp-help cp-tabular-nums">{slot.hours}</span>
                                {slot.isPeak ? <span className="cp-grw-tag cp-grw-tag--warm">较耗电</span> : null}
                              </div>
                              <span className="cp-help cp-tabular-nums">
                                {slot.count > 0
                                  ? `${slot.count} 次，${slot.median === null ? "未记分" : slot.median === 0 ? "中位 0 分平静" : `中位 ${slot.median} 分`}`
                                  : "暂无记录"}
                              </span>
                            </div>
                            <div className="cp-pm-bar-track" aria-hidden="true">
                              <span
                                className={`cp-pm-bar-fill cp-pm-bar-fill--${slot.tone}`}
                                style={{ width: `${slot.pct}%` }}
                              />
                            </div>
                            {slot.scene ? (
                              <span className="cp-help">常见画面：{slot.scene}</span>
                            ) : null}
                          </button>

                          {isFocused ? (
                            <div className="s17-pmap-slot-handoff">
                              {onCreateAnchorFromSlot ? (
                                <button
                                  type="button"
                                  className="s17-pmap-handoff-btn"
                                  onClick={() =>
                                    onCreateAnchorFromSlot({
                                      slotKey: slot.key,
                                      slotLabel: slot.label,
                                      hours: slot.hours,
                                      scene: slot.scene,
                                    })
                                  }
                                >
                                  <span>给「{slot.label}」设一条如果-就锚点</span>
                                  <span aria-hidden="true">→</span>
                                </button>
                              ) : (
                                <AppLink className="s17-pmap-handoff-btn" to={handoffUrl}>
                                  <span>给「{slot.label}」设一条如果-就锚点</span>
                                  <span aria-hidden="true">→</span>
                                </AppLink>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="cp-help cp-copy-flush">
                  再记下几笔带时间的日常瞬间，这里会整理出你全天最容易耗电的时段。
                </p>
              )}
            </section>

            {/* 图谱 3：previous_period_comparison 五维压力因子双期对照（叠层条形 / 拉幕前后对照） */}
            <section className="cp-grw-panel cp-pm-section" aria-label="五维养育压力双期对照">
              <div className="cp-row-between">
                <div className="cp-stack-xs">
                  <h4>五维压力结构与双期对照</h4>
                  <span className="cp-help">
                    {fiveFactorView.hasComparison
                      ? fiveFactorView.summaryText
                      : fiveFactorView.comparisonReason}
                  </span>
                </div>
                {fiveFactorView.available && fiveFactorView.hasComparison ? (
                  <div className="s17-pmap-mode-seg" role="group" aria-label="切换五维双期对照视图">
                    <button
                      type="button"
                      className={`s17-pmap-mode-btn${factorViewMode === "overlay" ? " is-active" : ""}`}
                      aria-pressed={factorViewMode === "overlay"}
                      onClick={() => setFactorViewMode("overlay")}
                    >
                      叠层条形
                    </button>
                    <button
                      type="button"
                      className={`s17-pmap-mode-btn${factorViewMode === "curtain" ? " is-active" : ""}`}
                      aria-pressed={factorViewMode === "curtain"}
                      onClick={() => setFactorViewMode("curtain")}
                    >
                      拉幕对比
                    </button>
                  </div>
                ) : null}
              </div>

              {fiveFactorView.available && fiveFactorView.hasComparison && factorViewMode === "overlay" ? (
                <div className="cp-pm-legend" aria-hidden="true">
                  <span className="cp-pm-legend-item">
                    <i className="cp-pm-swatch cp-pm-swatch--solid" />
                    本周期（青瓷实条）
                  </span>
                  <span className="cp-pm-legend-item">
                    <i className="cp-pm-swatch cp-pm-swatch--dashed" />
                    上一周期（浅墨虚标）
                  </span>
                </div>
              ) : null}

              {fiveFactorView.available ? (
                fiveFactorView.hasComparison && factorViewMode === "curtain" ? (
                  <div className="cp-stack-sm">
                    <InkCurtainCompare
                      beforeLabel={`上一周期（${fiveFactorView.cmpDays}天）`}
                      afterLabel={`本周期（${fiveFactorView.cmpDays}天）`}
                      ariaLabel="五维养育压力上一周期与本周期拉幕对照"
                      quietSafetyMode={isLockedHighRisk}
                      before={
                        <div className="s17-pmap-curtain-pane s17-pmap-curtain-pane--prev">
                          <div className="s17-pmap-curtain-head">
                            <span className="s17-pmap-curtain-kicker">上一周期参考占比</span>
                            <span className="cp-help">浅墨底色，仅作个人纵向回看</span>
                          </div>
                          {fiveFactorView.items.map((factor) => {
                            const prevVal = factor.previousPct ?? 0;
                            return (
                              <div key={`prev-${factor.code}`} className="s17-pmap-curtain-row">
                                <div className="cp-pm-factor-top">
                                  <strong className="s17-pmap-curtain-label">{factor.label}</strong>
                                  <span className="s17-pmap-curtain-val cp-tabular-nums">{prevVal}%</span>
                                </div>
                                <div className="cp-pm-factor-track" aria-hidden="true">
                                  <span
                                    className="s17-pmap-curtain-bar s17-pmap-curtain-bar--prev"
                                    style={{ width: `${prevVal === 0 ? 0 : Math.max(4, prevVal)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      }
                      after={
                        <div className="s17-pmap-curtain-pane s17-pmap-curtain-pane--curr">
                          <div className="s17-pmap-curtain-head">
                            <span className="s17-pmap-curtain-kicker">本周期结构占比</span>
                            <span className="cp-help">青瓷色条，呈现近期重心变化</span>
                          </div>
                          {fiveFactorView.items.map((factor) => (
                            <div key={`curr-${factor.code}`} className="s17-pmap-curtain-row">
                              <div className="cp-pm-factor-top">
                                <strong className="s17-pmap-curtain-label">{factor.label}</strong>
                                <div className="cp-row cp-row-tight cp-tabular-nums">
                                  <span className="s17-pmap-curtain-val s17-pmap-curtain-val--curr">
                                    {factor.currentPct}%
                                  </span>
                                  {factor.deltaPct !== null ? (
                                    <span className="s17-pmap-curtain-delta">
                                      {factor.deltaPct === 0
                                        ? "持平"
                                        : factor.deltaPct < 0
                                          ? `降 ${Math.abs(factor.deltaPct)}`
                                          : `升 ${factor.deltaPct}`}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              <div className="cp-pm-factor-track" aria-hidden="true">
                                <span
                                  className="s17-pmap-curtain-bar s17-pmap-curtain-bar--curr"
                                  style={{ width: `${factor.currentPct === 0 ? 0 : Math.max(4, factor.currentPct)}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      }
                    />
                    <p className="cp-help cp-copy-flush">{fiveFactorView.boundaryNotice}</p>
                  </div>
                ) : (
                  <div className="cp-pm-factor-list">
                    {fiveFactorView.items.map((factor) => (
                      <div key={factor.code} className="cp-pm-factor-row">
                        <div className="cp-pm-factor-top">
                          <strong>{factor.label}</strong>
                          <div className="cp-row cp-row-tight cp-tabular-nums">
                            <span className="cp-pm-factor-pct">{factor.currentPct}%</span>
                            {factor.deltaPct !== null ? (
                              <span
                                className={`cp-pm-factor-delta${
                                  factor.deltaPct < 0
                                    ? " is-down"
                                    : factor.deltaPct > 0
                                      ? " is-up"
                                      : ""
                                }`}
                              >
                                {factor.deltaPct === 0
                                  ? "持平"
                                  : factor.deltaPct < 0
                                    ? `降 ${Math.abs(factor.deltaPct)} 百分点`
                                    : `升 ${factor.deltaPct} 百分点`}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="cp-pm-factor-track" aria-hidden="true">
                          {factor.previousPct !== null ? (
                            <span
                              className="cp-pm-factor-prev-band"
                              style={{ width: `${factor.previousPct}%` }}
                            />
                          ) : null}
                          <span
                            className={`cp-pm-factor-curr-bar cp-pm-factor-curr-bar--${factor.tone}`}
                            style={{ width: `${factor.currentPct === 0 ? 0 : Math.max(4, factor.currentPct)}%` }}
                          />
                          {factor.previousPct !== null ? (
                            <span
                              className="cp-pm-factor-prev-marker"
                              style={{ left: `${Math.min(98, Math.max(0, factor.previousPct))}%` }}
                              title={`上一周期 ${factor.previousPct}%`}
                            />
                          ) : null}
                        </div>
                        {factor.previousPct !== null ? (
                          <span className="cp-help cp-tabular-nums">
                            上一周期占比 {factor.previousPct}%
                          </span>
                        ) : null}
                      </div>
                    ))}
                    <p className="cp-help cp-copy-flush">{fiveFactorView.boundaryNotice}</p>
                  </div>
                )
              ) : (
                <p className="cp-help cp-copy-flush">{fiveFactorView.reason}</p>
              )}
            </section>
          </div>

          {/* 图谱 4：workshop_reflection_summary 10 工坊沉淀 + Top 3 管用卡 + 九宫格变化 + 同量表前后对比 */}
          <section className="cp-grw-panel cp-pm-section" aria-label="工坊沉淀、实测管用卡与前后对照">
            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <h4>工坊沉淀与实测管用线索</h4>
                <span className="cp-help">汇总你近期的实测降温卡、松动完美工坊足迹、九宫格与同量表变化</span>
              </div>
              <AppLink className="cp-text-link" to="/companion/topic">
                进入 10 套循证工坊 →
              </AppLink>
            </div>

            <div className="cp-grw-grid-2">
              {/* 左栏：实测最管用 Top 3 卡 + 已做对的保护力量 */}
              <div className="cp-stack-sm">
                <div className="cp-pm-subblock">
                  <h5 className="cp-pm-subhead">实测最管用 Top 3 微卡</h5>
                  {reflectionView.topCards.length > 0 ? (
                    <div className="cp-grw-hairline-list">
                      {reflectionView.topCards.map((card, idx) => (
                        <AppLink
                          key={`top-card-${card.cardId}-${idx}`}
                          to={`/companion/training?card_id=${encodeURIComponent(card.cardId)}`}
                          className="cp-grw-hairline-row cp-grw-row-link"
                        >
                          <div className="cp-row cp-row-tight">
                            <span className="cp-pm-rank-num cp-tabular-nums">0{idx + 1}</span>
                            <strong>{card.title}</strong>
                          </div>
                          <span
                            className={`cp-grw-delta${
                              card.medianDrop > 0 ? " cp-grw-delta--calm" : card.medianDrop < 0 ? " cp-grw-delta--warm" : ""
                            }`}
                          >
                            {card.dropText}
                          </span>
                        </AppLink>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help cp-copy-flush">
                      完成几次带练前、练后温度记录的微卡打卡后，这里会排出对你降温最顺手的前 3 张卡。
                    </p>
                  )}
                </div>

                {/* 九宫格前后变化 */}
                <div className="cp-pm-subblock">
                  <h5 className="cp-pm-subhead">养育完美标准九宫格前后变化</h5>
                  {reflectionView.hasSelfCheckDiff ? (
                    <div className="cp-stack-xs">
                      {reflectionView.easedTiles.length > 0 ? (
                        <div className="cp-pm-diff-row">
                          <span className="cp-grw-tag">已松动</span>
                          <span className="cp-copy-soft">{reflectionView.easedTiles.join("、")}</span>
                        </div>
                      ) : null}
                      {reflectionView.steadyTiles.length > 0 ? (
                        <div className="cp-pm-diff-row">
                          <span className="cp-grw-tag cp-grw-tag--muted">持续留意</span>
                          <span className="cp-copy-soft">{reflectionView.steadyTiles.join("、")}</span>
                        </div>
                      ) : null}
                      {reflectionView.newTiles.length > 0 ? (
                        <div className="cp-pm-diff-row">
                          <span className="cp-grw-tag cp-grw-tag--warm">近期新浮现</span>
                          <span className="cp-copy-soft">{reflectionView.newTiles.join("、")}</span>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <p className="cp-help cp-copy-flush">
                      在松动完美专题完成两次不同日期的九宫格自检后，这里会自动标出哪些条规已经松动。
                    </p>
                  )}
                </div>

                {/* 同量表前后对比 */}
                <div className="cp-pm-subblock">
                  <h5 className="cp-pm-subhead">同量表前后对照</h5>
                  {reflectionView.scales.length > 0 ? (
                    <div className="cp-grw-hairline-list">
                      {reflectionView.scales.map((sc) => (
                        <div key={sc.key} className="cp-grw-hairline-row">
                          <div className="cp-stack-xs">
                            <strong>《{sc.title}》</strong>
                            <span className="cp-help cp-tabular-nums">
                              间隔 {sc.daysApart} 天，{sc.directionLabel}
                            </span>
                          </div>
                          <span
                            className={`cp-grw-delta${
                              sc.delta < 0 ? " cp-grw-delta--calm" : sc.delta > 0 ? " cp-grw-delta--warm" : ""
                            }`}
                          >
                            {sc.previousScore} → {sc.latestScore} 分
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="cp-help cp-copy-flush">
                      {sanitizeText(report.sections.worksheet_compare?.reason) ||
                        "同一份支持性量表间隔 14 天完成两次同版本自评后，这里会自动呈现前后分数变化。"}
                    </p>
                  )}
                </div>
              </div>

              {/* 右栏：10 工坊沉淀摘要 + 保护力量 + 未来 2 周极轻微调 */}
              <div className="cp-stack-sm">
                <div className="cp-pm-subblock">
                  <h5 className="cp-pm-subhead">10 套循证工坊沉淀手账</h5>
                  {reflectionView.workshops.length > 0 ? (
                    <div className="cp-pm-workshop-list s17-pmap-ws-gallery">
                      {reflectionView.workshops.map((ws) => (
                        <AppLink
                          key={ws.key}
                          to={`/companion/topic?workshop=${encodeURIComponent(ws.workshopParam)}&tier=l3`}
                          className="cp-pm-workshop-card s17-pmap-ws-slip"
                        >
                          <div className="s17-pmap-ws-top">
                            <div className="s17-pmap-ws-title-group">
                              <strong>{ws.title}</strong>
                              <span className="cp-grw-tag cp-grw-tag--muted cp-tabular-nums">
                                {ws.countBadge}
                              </span>
                            </div>
                            <InkStampSeal
                              label={ws.sealLabel}
                              tone="celadon"
                              size="sm"
                              quietSafetyMode={isLockedHighRisk}
                            />
                          </div>
                          <p className="cp-copy-soft cp-copy-flush">{ws.detail}</p>
                          <span className="cp-pm-workshop-go s17-pmap-ws-go">回看沉淀与微调 →</span>
                        </AppLink>
                      ))}
                    </div>
                  ) : (
                    <div className="cp-grw-subcard--accent">
                      <p className="cp-copy-soft cp-copy-flush">
                        还没有工坊留痕。挑一个 2–4 分钟的小工坊（如价值饼图、裁判调音台或睡前合上今天），保存后会自动汇总到这里。
                      </p>
                      <div>
                        <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/topic">
                          去看看 10 套循证工坊
                        </AppLink>
                      </div>
                    </div>
                  )}
                </div>

                {reflectionView.strengths.length > 0 ? (
                  <div className="cp-pm-subblock">
                    <h5 className="cp-pm-subhead">你已经做稳的保护力量</h5>
                    <ul className="cp-crs-list">
                      {reflectionView.strengths.map((line, i) => (
                        <li key={`str-${i}`}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {hasMicroRoute && microRoute ? (
                  <div className="cp-grw-warm-note">
                    <span className="cp-grw-warm-kicker">未来 2 周极轻微调参考</span>
                    {microRoute.week_1?.micro_action ? (
                      <p className="cp-copy-soft cp-copy-flush">
                        <strong>先松动一格（{sanitizeText(microRoute.week_1.focus_factor_label)}）：</strong>
                        {sanitizeText(microRoute.week_1.micro_action)}
                      </p>
                    ) : null}
                    {microRoute.week_2?.micro_action ? (
                      <p className="cp-copy-soft cp-copy-flush">
                        <strong>再稳住修复：</strong>
                        {sanitizeText(microRoute.week_2.micro_action)}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          {/* 常见感受词与原话回看 */}
          {validSceneWords.length > 0 || validOwnWords.length > 0 ? (
            <div className="cp-grw-grid-2">
              {validSceneWords.length > 0 ? (
                <section className="cp-grw-panel">
                  <h4>不同场景常出现的感受词</h4>
                  <div className="cp-grw-hairline-list">
                    {validSceneWords.map((item, idx) => (
                      <div key={`sw-${idx}`} className="cp-grw-hairline-row">
                        <div>
                          <strong>{formatScene(item.scene)}</strong>：
                          {(item.top_emotions || []).map(sanitizeText).filter(Boolean).join("、") || "暂无高频词"}
                        </div>
                        {isFiniteNum(item.median_intensity) ? (
                          <span className="cp-help cp-tabular-nums">
                            {Number(item.median_intensity) === 0 ? "0 分平静" : `中位 ${item.median_intensity} 分`}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {validOwnWords.length > 0 ? (
                <section className="cp-grw-panel">
                  <h4>你写下的原话回看</h4>
                  <div className="cp-stack-sm">
                    {validOwnWords.slice(0, 4).map(([scene, lines]) => (
                      <div key={scene} className="cp-grw-words-card">
                        <span className="cp-grw-tag cp-grw-tag--warm">{formatScene(scene)}</span>
                        <ul className="cp-crs-list">
                          {lines.slice(0, 4).map((line, i) => (
                            <li key={i}>{sanitizeText(line)}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
