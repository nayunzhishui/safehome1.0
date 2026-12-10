// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
import React, { useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { AppLink } from "../../router";
import { SpringNumberTicker } from "../SpringNumberTicker";

export interface PieSlice {
  id: string;
  label: string;
  pct: number;
  color: string;
}

export interface PieSnapshot {
  id: string;
  savedAt: string;
  modeLabel: string;
  summary: string;
  note: string;
}

export const PIE_SLICE_PALETTE = [
  "var(--cp-pie-1)",
  "var(--cp-pie-2)",
  "var(--cp-pie-3)",
  "var(--cp-pie-4)",
  "var(--cp-pie-5)",
  "var(--cp-pie-6)",
  "var(--cp-pie-7)",
  "var(--cp-pie-8)",
] as const;

export const INITIAL_NOW_SLICES: PieSlice[] = [
  { id: "mother", label: "养育与陪伴", pct: 68, color: PIE_SLICE_PALETTE[0] },
  { id: "work", label: "工作与事务", pct: 20, color: PIE_SLICE_PALETTE[1] },
  { id: "rest", label: "身体与休息", pct: 12, color: PIE_SLICE_PALETTE[2] },
];

const PIE_BASELINE_TEMPLATES: ReadonlyArray<{ label: string; slices: PieSlice[] }> = [
  {
    label: "紧绷现状",
    slices: [
      { id: "mother", label: "养育与陪伴", pct: 72, color: PIE_SLICE_PALETTE[0] },
      { id: "work", label: "工作与事务", pct: 18, color: PIE_SLICE_PALETTE[1] },
      { id: "rest", label: "身体与休息", pct: 10, color: PIE_SLICE_PALETTE[2] },
    ],
  },
  {
    label: "留出喘息示例",
    slices: [
      { id: "mother", label: "养育与陪伴", pct: 40, color: PIE_SLICE_PALETTE[0] },
      { id: "work", label: "工作与事务", pct: 20, color: PIE_SLICE_PALETTE[1] },
      { id: "rest", label: "身体与休息", pct: 18, color: PIE_SLICE_PALETTE[2] },
      { id: "partner", label: "伴侣与亲密", pct: 12, color: PIE_SLICE_PALETTE[3] },
      { id: "hobby", label: "独处与爱好", pct: 10, color: PIE_SLICE_PALETTE[5] },
    ],
  },
];

const PRESET_NEW_ROLES = [
  "伴侣与亲密",
  "身体与休息",
  "朋友与社交",
  "独处与爱好",
  "工作与事务",
  "父母与长辈",
  "家务与后勤",
  "学习与成长",
] as const;

const MIN_PCT = 5;
const MAX_SLICES = 8;

/** Guarantee integer percentages always sum to exactly 100 with every slice >= MIN_PCT. */
export function rebalanceSlices(slices: PieSlice[], lockedId?: string, targetPct?: number): PieSlice[] {
  if (slices.length === 0) return slices;
  if (slices.length === 1) return [{ ...slices[0], pct: 100 }];

  const next = slices.map((s) => ({ ...s, pct: Math.max(MIN_PCT, Math.round(s.pct)) }));

  if (lockedId && typeof targetPct === "number") {
    const idx = next.findIndex((s) => s.id === lockedId);
    if (idx >= 0) {
      const maxAllowed = 100 - MIN_PCT * (next.length - 1);
      const clamped = Math.max(MIN_PCT, Math.min(maxAllowed, Math.round(targetPct)));
      next[idx].pct = clamped;

      const remainingTarget = 100 - clamped;
      const others = next.filter((_, i) => i !== idx);
      const otherSum = others.reduce((acc, s) => acc + s.pct, 0) || others.length;

      let allocated = 0;
      others.forEach((o, i) => {
        if (i === others.length - 1) {
          o.pct = Math.max(MIN_PCT, remainingTarget - allocated);
        } else {
          const share = Math.max(
            MIN_PCT,
            Math.round((o.pct / otherSum) * remainingTarget),
          );
          const maxForThis = remainingTarget - allocated - MIN_PCT * (others.length - 1 - i);
          o.pct = Math.max(MIN_PCT, Math.min(maxForThis, share));
          allocated += o.pct;
        }
      });
    }
  }

  // Final exact-100 correction pass
  let diff = 100 - next.reduce((acc, s) => acc + s.pct, 0);
  let guard = 0;
  while (diff !== 0 && guard < 200) {
    guard += 1;
    const candidates = next
      .filter((s) => s.id !== lockedId && (diff > 0 || s.pct > MIN_PCT))
      .sort((a, b) => (diff > 0 ? a.pct - b.pct : b.pct - a.pct));
    const pick = candidates[0] || next[0];
    if (!pick) break;
    const step = diff > 0 ? 1 : -1;
    if (pick.pct + step >= MIN_PCT) {
      pick.pct += step;
      diff -= step;
    } else {
      break;
    }
  }
  return next;
}

function describePieArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const sweep = Math.min(359.9, Math.max(0.5, endDeg - startDeg));
  const startRad = ((startDeg - 90) * Math.PI) / 180;
  const endRad = ((startDeg + sweep - 90) * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

function clientToSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = svg.getBoundingClientRect();
  const x = ((clientX - rect.left) / Math.max(1, rect.width)) * 240;
  const y = ((clientY - rect.top) / Math.max(1, rect.height)) * 240;
  return { x, y };
}

function pointToAngleDeg(x: number, y: number): number {
  const rad = Math.atan2(y - 120, x - 120);
  const deg = (rad * 180) / Math.PI + 90;
  return ((deg % 360) + 360) % 360;
}

export interface ValuePieWorkshopProps {
  pieMode: "now" | "ease";
  onChangePieMode: (mode: "now" | "ease") => void;
  nowSlices: PieSlice[];
  easeSlices: PieSlice[];
  easeEdited?: boolean;
  onChangeNowSlices: React.Dispatch<React.SetStateAction<PieSlice[]>>;
  onChangeEaseSlices: React.Dispatch<React.SetStateAction<PieSlice[]>>;
  guideTrigger?: React.ReactNode;
  guideDrawer?: React.ReactNode;
}

interface DragPullState {
  type: "pull";
  sliceId: string;
  startX: number;
  startY: number;
  midRad: number;
  baseOffset: number;
  moved: boolean;
}

interface DragBoundaryState {
  type: "boundary";
  leftIndex: number;
  rightIndex: number;
  startAngleDeg: number;
  pairStartDeg: number;
  pairTotalPct: number;
}

export function ValuePieWorkshop({
  pieMode,
  onChangePieMode,
  nowSlices,
  easeSlices,
  easeEdited = true,
  onChangeNowSlices,
  onChangeEaseSlices,
  guideTrigger,
  guideDrawer,
}: ValuePieWorkshopProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [pulledSliceId, setPulledSliceId] = useState<string | null>("mother");
  const [hoveredSliceId, setHoveredSliceId] = useState<string | null>(null);
  const [livePullOffsets, setLivePullOffsets] = useState<Record<string, number>>({});
  const [customSliceName, setCustomSliceName] = useState("");
  const [sliceNotice, setSliceNotice] = useState("");

  // Merge mode state
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState("");

  const dragRef = useRef<DragPullState | DragBoundaryState | null>(null);

  const effectiveEaseSlices = easeEdited ? easeSlices : nowSlices;
  const currentSlices = pieMode === "now" ? nowSlices : effectiveEaseSlices;
  const setCurrentSlices = pieMode === "now" ? onChangeNowSlices : onChangeEaseSlices;

  const largestSlice = useMemo(
    () => [...currentSlices].sort((a, b) => b.pct - a.pct)[0] || null,
    [currentSlices],
  );

  const pieGeometry = useMemo(() => {
    let cursor = 0;
    return currentSlices.map((slice, index) => {
      const startDeg = cursor;
      const sweepDeg = (slice.pct / 100) * 360;
      const endDeg = startDeg + sweepDeg;
      cursor = endDeg;
      const midDeg = startDeg + sweepDeg / 2;
      const midRad = ((midDeg - 90) * Math.PI) / 180;
      const endRad = ((endDeg - 90) * Math.PI) / 180;

      const offset =
        livePullOffsets[slice.id] !== undefined
          ? livePullOffsets[slice.id]
          : pulledSliceId === slice.id
            ? 16
            : 0;
      const dx = Math.cos(midRad) * offset;
      const dy = Math.sin(midRad) * offset;
      const labelR = 68;
      const lx = 120 + Math.cos(midRad) * labelR;
      const ly = 120 + Math.sin(midRad) * labelR;

      // Handle on seam between this slice and next slice
      const handleX = 120 + Math.cos(endRad) * 94;
      const handleY = 120 + Math.sin(endRad) * 94;

      return {
        ...slice,
        index,
        startDeg,
        endDeg,
        midDeg,
        midRad,
        d: describePieArc(120, 120, 94, startDeg, endDeg),
        dx,
        dy,
        lx,
        ly,
        handleX,
        handleY,
      };
    });
  }, [currentSlices, pulledSliceId, livePullOffsets]);

  const pulledSlice = useMemo(
    () => currentSlices.find((s) => s.id === pulledSliceId) || null,
    [currentSlices, pulledSliceId],
  );

  function toggleMergePick(sliceId: string) {
    const next = mergeSelectedIds.includes(sliceId)
      ? mergeSelectedIds.filter((id) => id !== sliceId)
      : mergeSelectedIds.length >= 2
        ? [mergeSelectedIds[1], sliceId]
        : [...mergeSelectedIds, sliceId];
    setMergeSelectedIds(next);
    const first = currentSlices.find((slice) => slice.id === next[0]);
    const second = currentSlices.find((slice) => slice.id === next[1]);
    setMergeName(first && second ? `${first.label}与${second.label}`.slice(0, 12) : "");
  }

  function handleSlicePointerDown(
    event: React.PointerEvent<SVGGElement>,
    sliceId: string,
    midRad: number,
  ) {
    if (mergeMode) {
      event.stopPropagation();
      toggleMergePick(sliceId);
      return;
    }
    const svg = svgRef.current;
    if (!svg) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const pt = clientToSvgPoint(svg, event.clientX, event.clientY);
    dragRef.current = {
      type: "pull",
      sliceId,
      startX: pt.x,
      startY: pt.y,
      midRad,
      baseOffset: pulledSliceId === sliceId ? 16 : 0,
      moved: false,
    };
  }

  function handleBoundaryPointerDown(
    event: React.PointerEvent<SVGCircleElement>,
    leftIndex: number,
  ) {
    if (mergeMode || currentSlices.length < 2) return;
    const svg = svgRef.current;
    if (!svg) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rightIndex = (leftIndex + 1) % currentSlices.length;
    const leftGeo = pieGeometry[leftIndex];
    const rightGeo = pieGeometry[rightIndex];
    if (!leftGeo || !rightGeo) return;
    dragRef.current = {
      type: "boundary",
      leftIndex,
      rightIndex,
      startAngleDeg: leftGeo.endDeg,
      pairStartDeg: leftGeo.startDeg,
      pairTotalPct: leftGeo.pct + rightGeo.pct,
    };
  }

  function handleSvgPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    const svg = svgRef.current;
    if (!drag || !svg) return;

    const pt = clientToSvgPoint(svg, event.clientX, event.clientY);

    if (drag.type === "pull") {
      const vx = pt.x - drag.startX;
      const vy = pt.y - drag.startY;
      if (Math.hypot(vx, vy) > 4) {
        drag.moved = true;
      }
      const radialDelta = vx * Math.cos(drag.midRad) + vy * Math.sin(drag.midRad);
      const nextOffset = Math.max(0, Math.min(22, drag.baseOffset + radialDelta));
      setLivePullOffsets({ [drag.sliceId]: nextOffset });
      return;
    }

    if (drag.type === "boundary") {
      const pointerDeg = pointToAngleDeg(pt.x, pt.y);
      const deltaFromPairStart = ((pointerDeg - drag.pairStartDeg) % 360 + 360) % 360;
      const proposedLeftPct = Math.round((deltaFromPairStart / 360) * 100);
      const clampedLeftPct = Math.max(
        MIN_PCT,
        Math.min(drag.pairTotalPct - MIN_PCT, proposedLeftPct),
      );
      const nextRightPct = drag.pairTotalPct - clampedLeftPct;

      setCurrentSlices((prev) => {
        if (!prev[drag.leftIndex] || !prev[drag.rightIndex]) return prev;
        if (prev[drag.leftIndex].pct === clampedLeftPct) return prev;
        const copy = prev.map((s) => ({ ...s }));
        copy[drag.leftIndex].pct = clampedLeftPct;
        copy[drag.rightIndex].pct = nextRightPct;
        return rebalanceSlices(copy);
      });
    }
  }

  function handleSvgPointerUp() {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;

    if (drag.type === "pull") {
      const finalOffset = livePullOffsets[drag.sliceId];
      setLivePullOffsets({});
      if (!drag.moved) {
        setPulledSliceId((prev) => (prev === drag.sliceId ? null : drag.sliceId));
      } else {
        setPulledSliceId(finalOffset !== undefined && finalOffset >= 9 ? drag.sliceId : null);
      }
    }
  }

  function updateSlicePct(id: string, nextPct: number) {
    setCurrentSlices((prev) => rebalanceSlices(prev, id, nextPct));
  }

  function addPieSlice(label: string) {
    const trimmed = label.trim();
    if (!trimmed) return;
    if (currentSlices.length >= MAX_SLICES) {
      setSliceNotice("最多切分 8 块角色，可先合并或删去一块再添加。");
      return;
    }
    if (currentSlices.some((s) => s.label === trimmed)) {
      setSliceNotice("这一块已经在圆盘里了，可以直接调整它的比例。");
      return;
    }
    setSliceNotice("");
    const nextColor = PIE_SLICE_PALETTE[currentSlices.length % PIE_SLICE_PALETTE.length];
    const newId = `slice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const carvePct = Math.min(18, Math.max(10, Math.round(100 / (currentSlices.length + 1))));
    setCurrentSlices((prev) => {
      const extended = [...prev, { id: newId, label: trimmed, pct: carvePct, color: nextColor }];
      return rebalanceSlices(extended, newId, carvePct);
    });
    setPulledSliceId(newId);
    setCustomSliceName("");
  }

  function removePieSlice(id: string) {
    if (currentSlices.length <= 2) return;
    setSliceNotice("");
    setCurrentSlices((prev) => rebalanceSlices(prev.filter((s) => s.id !== id)));
    if (pulledSliceId === id) setPulledSliceId(null);
  }

  function confirmMergeSlices() {
    if (mergeSelectedIds.length !== 2) return;
    const [firstId, secondId] = mergeSelectedIds;
    const first = currentSlices.find((s) => s.id === firstId);
    const second = currentSlices.find((s) => s.id === secondId);
    if (!first || !second) return;
    setSliceNotice("");
    const label = mergeName.trim() || `${first.label}与${second.label}`.slice(0, 12);
    const combinedPct = first.pct + second.pct;
    const mergedId = `merged-${Date.now()}`;
    setCurrentSlices((prev) => {
      const next: PieSlice[] = [];
      for (const s of prev) {
        if (s.id === firstId) {
          next.push({ id: mergedId, label, pct: combinedPct, color: first.color });
        } else if (s.id !== secondId) {
          next.push(s);
        }
      }
      return rebalanceSlices(next);
    });
    setPulledSliceId(mergedId);
    setMergeMode(false);
    setMergeSelectedIds([]);
    setMergeName("");
  }

  const focusedSlice = useMemo(
    () =>
      currentSlices.find((s) => s.id === (hoveredSliceId || pulledSliceId)) ||
      largestSlice,
    [currentSlices, hoveredSliceId, pulledSliceId, largestSlice],
  );

  function applyTemplate(slices: PieSlice[]) {
    setSliceNotice("");
    setMergeMode(false);
    setMergeSelectedIds([]);
    const cloned = slices.map((s) => ({ ...s }));
    setCurrentSlices(rebalanceSlices(cloned));
    setPulledSliceId(cloned[0]?.id || null);
  }

  return (
    <section className="cp-card cp-pie-card" aria-label="自我价值饼图工坊">
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">自我价值饼图</h3>
        </div>
        <div className="cp-ws-panel-head-actions">
          <div className="cp-row cp-row-tight" role="group" aria-label="切换现在与想松动状态">
            <button
              type="button"
              className={`cp-pill${pieMode === "now" ? " is-active" : ""}`}
              aria-pressed={pieMode === "now"}
              onClick={() => {
                onChangePieMode("now");
                setSliceNotice("");
                setMergeMode(false);
                setMergeSelectedIds([]);
              }}
            >
              现在的分配
            </button>
            <button
              type="button"
              className={`cp-pill${pieMode === "ease" ? " is-active" : ""}`}
              aria-pressed={pieMode === "ease"}
              onClick={() => {
                onChangePieMode("ease");
                setSliceNotice("");
                setMergeMode(false);
                setMergeSelectedIds([]);
              }}
            >
              想松动一点
            </button>
          </div>
          {guideTrigger}
        </div>
      </div>

      {guideDrawer}

      {/* 快捷现状模板行（已将重复快照按钮合并到右侧主保存区） */}
      <div className="cp-pie-summary-row" role="status" aria-live="polite">
        <div className="cp-row cp-pie-template-row" role="group" aria-label="套用快捷分配模板">
          <span className="cp-help">快捷起点</span>
          {PIE_BASELINE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              onClick={() => applyTemplate(tpl.slices)}
            >
              {tpl.label}
            </button>
          ))}
        </div>
        <span className="cp-help cp-tabular">
          {pieMode === "now" ? "正在查看现在的分配" : "正在微调想松动一点"}
        </span>
      </div>

      <div className="cp-pie-stage">
        <div className="cp-pie-svg-wrap">
          <div className="cp-pie-canvas-box">
            <svg
              ref={svgRef}
              viewBox="0 0 240 240"
              className="cp-pie-svg"
              role="img"
              aria-label="可拖拽调节与拉出的自我价值角色饼图"
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
            >
              {/* Subtle base rim */}
              <circle cx="120" cy="120" r="102" fill="none" stroke="var(--cp-line)" strokeDasharray="3 4" />
              <g className="cp-pie-disk is-steady">
                {pieGeometry.map((slice) => {
                  const isMergePicked = mergeSelectedIds.includes(slice.id);
                  const isPulled = pulledSliceId === slice.id;
                  const isHovered = hoveredSliceId === slice.id;
                  const hoverExtra = isHovered && !isPulled && !dragRef.current ? 5 : 0;
                  const targetX = slice.dx + Math.cos(slice.midRad) * hoverExtra;
                  const targetY = slice.dy + Math.sin(slice.midRad) * hoverExtra;
                  return (
                    <motion.g
                      key={slice.id}
                      initial={false}
                      animate={{ x: targetX, y: targetY }}
                      transition={
                        dragRef.current
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 280, damping: 24 }
                      }
                      className={mergeMode ? "cp-pie-slice-g is-merge" : "cp-pie-slice-g"}
                      onMouseEnter={() => setHoveredSliceId(slice.id)}
                      onMouseLeave={() => setHoveredSliceId((prev) => (prev === slice.id ? null : prev))}
                      onPointerDown={(e) => handleSlicePointerDown(e, slice.id, slice.midRad)}
                    >
                      <path
                        d={slice.d}
                        fill={slice.color}
                        stroke={isMergePicked ? "var(--cp-ink)" : "var(--cp-surface)"}
                        strokeWidth={isMergePicked ? "3.5" : "2.5"}
                        opacity={
                          mergeMode
                            ? isMergePicked
                              ? 1
                              : 0.55
                            : hoveredSliceId
                              ? isHovered
                                ? 1
                                : 0.72
                              : pulledSliceId && !isPulled
                                ? 0.86
                                : 1
                        }
                      />
                      {slice.pct >= 14 && focusedSlice?.id !== slice.id && (
                        <text
                          x={slice.lx}
                          y={slice.ly}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="var(--cp-surface-pure)"
                          fontSize="12.5"
                          fontWeight="600"
                          className="cp-svg-no-pointer"
                        >
                          {slice.pct}%
                        </text>
                      )}
                    </motion.g>
                  );
                })}

                {/* 中心瓷白读数盘底座 */}
                <circle
                  cx="120"
                  cy="120"
                  r="41"
                  fill="var(--cp-surface)"
                  stroke="var(--cp-line)"
                  strokeWidth="1.5"
                  className="cp-svg-no-pointer"
                />

                {/* Interactive seam handles for direct pointer resizing */}
                {!mergeMode &&
                  currentSlices.length >= 2 &&
                  pieGeometry.map((slice) => (
                    <circle
                      key={`handle-${slice.id}`}
                      className="cp-pie-handle"
                      cx={slice.handleX}
                      cy={slice.handleY}
                      r={6.5}
                      fill="var(--cp-surface)"
                      stroke="var(--cp-primary)"
                      strokeWidth="2"
                      aria-hidden="true"
                      onPointerDown={(e) => handleBoundaryPointerDown(e, slice.index)}
                    />
                  ))}
              </g>
            </svg>

            {focusedSlice ? (
              <div className="cp-pie-center-readout" aria-hidden="true">
                <strong className="cp-pie-center-pct cp-tabular">
                  <SpringNumberTicker value={focusedSlice.pct} suffix="%" />
                </strong>
                <span className="cp-pie-center-label">{focusedSlice.label.slice(0, 5)}</span>
              </div>
            ) : null}
          </div>
          <span className="cp-help cp-pie-svg-hint">
            {mergeMode
              ? `合并模式：请点选 2 块（已选 ${mergeSelectedIds.length} / 2）`
              : "拖扇区可拉出，拖边缘白点可调占比"}
          </span>
        </div>

        <div className="cp-stack-sm">
          {currentSlices.map((slice) => {
            const isPicked = mergeSelectedIds.includes(slice.id);
            const isRowHighlighted = hoveredSliceId === slice.id || pulledSliceId === slice.id;
            return (
              <div
                key={slice.id}
                className={`cp-pie-slice-row${isPicked ? " is-merge-picked" : ""}${isRowHighlighted ? " is-focused" : ""}`}
                onMouseEnter={() => setHoveredSliceId(slice.id)}
                onMouseLeave={() => setHoveredSliceId((prev) => (prev === slice.id ? null : prev))}
              >
                <div className="cp-row-between">
                  <div className="cp-row cp-pie-row-main">
                    <span
                      className="cp-pie-swatch"
                      style={{ background: slice.color }}
                      aria-hidden="true"
                    />
                    <strong className="cp-pie-row-label">{slice.label}</strong>
                    <span className="cp-pie-row-pct cp-tabular">{slice.pct}%</span>
                  </div>
                  <div className="cp-row cp-pie-slice-actions">
                    {mergeMode ? (
                      <button
                        type="button"
                        className={`cp-btn cp-btn-sm ${isPicked ? "cp-btn-secondary" : "cp-btn-outline"}`}
                        onClick={() => toggleMergePick(slice.id)}
                      >
                        {isPicked ? "已选中" : "选中合并"}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="cp-btn cp-btn-ghost cp-btn-sm"
                          onClick={() =>
                            setPulledSliceId((prev) => (prev === slice.id ? null : slice.id))
                          }
                        >
                          {pulledSliceId === slice.id ? "放回" : "拉出"}
                        </button>
                        {currentSlices.length > 2 && (
                          <button
                            type="button"
                            className="cp-btn cp-btn-ghost cp-btn-sm"
                            onClick={() => removePieSlice(slice.id)}
                          >
                            删去
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {!mergeMode && (
                  <input
                    type="range"
                    min={MIN_PCT}
                    max={100 - MIN_PCT * (currentSlices.length - 1)}
                    value={slice.pct}
                    className="cp-range"
                    aria-label={`调整${slice.label}占比`}
                    onChange={(e) => updateSlicePct(slice.id, Number(e.target.value))}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified Quiet Insight & Dual-State Comparison (borderless hairline section) */}
      <div className="cp-pie-insight" aria-label="拉出观察与双态对照">
        {pulledSlice && !mergeMode && (
          <div className="cp-pie-pulled-note">
            <strong>
              已拉出「{pulledSlice.label}」（当前占 {pulledSlice.pct}%）
            </strong>
            <p className="cp-help">
              {pulledSlice.pct >= 60
                ? `当超过六成的分量都压在「${pulledSlice.label}」这一块上时，这里哪怕出现一点小波动，就很容易牵动你一整天的心情。试着切出 5% 到 10% 给休息或自己，不是少爱孩子，而是多加几根撑住自己的柱子。`
                : pulledSlice.pct >= 40
                  ? `「${pulledSlice.label}」目前占了接近一半的分量，其余 ${Math.max(0, 100 - pulledSlice.pct)}% 分布在另外 ${Math.max(0, currentSlices.length - 1)} 块。如果今天这里有点小起伏，看看另外几块能不能先替你托一下底。`
                  : `目前你的生活重心已经分散在 ${currentSlices.length} 块支点上，「${pulledSlice.label}」占 ${pulledSlice.pct}%。保留这份多元支点，心里会稳当很多。`}
            </p>
          </div>
        )}

        <div className="cp-pie-compare-mini">
          <div className="cp-pie-compare-col">
            <div className="cp-row-between">
              <strong className="cp-pie-compare-heading">现在</strong>
              <span className="cp-help">{nowSlices.length} 项</span>
            </div>
            <div className="cp-pie-bar-strip" aria-hidden="true">
              {nowSlices.map((s) => (
                <span key={s.id} style={{ width: `${s.pct}%`, background: s.color }} />
              ))}
            </div>
            <span className="cp-pie-compare-summary">
              {nowSlices.map((s) => `${s.label} ${s.pct}%`).join(" / ")}
            </span>
          </div>

          <div className="cp-pie-compare-col">
            <div className="cp-row-between">
              <strong className="cp-pie-compare-heading is-accent">想松动一点</strong>
              <span className="cp-help">
                {easeEdited ? `${effectiveEaseSlices.length} 项` : "待微调"}
              </span>
            </div>
            <div className="cp-pie-bar-strip" aria-hidden="true">
              {effectiveEaseSlices.map((s) => (
                <span key={s.id} style={{ width: `${s.pct}%`, background: s.color }} />
              ))}
            </div>
            <span className="cp-pie-compare-summary">
              {easeEdited
                ? effectiveEaseSlices.map((s) => `${s.label} ${s.pct}%`).join(" / ")
                : "点上方「想松动一点」，给休息或自己多挪出 5–10%"}
            </span>
          </div>
        </div>
      </div>

      {/* Clean Hairline Add / Merge Controls (no extra nested boxes) */}
      <div className="cp-pie-manage">
        <div className="cp-row-between">
          <span className="cp-label">切开新一块，或合并两块</span>
          {currentSlices.length >= 3 && (
            <button
              type="button"
              className={`cp-btn cp-btn-sm ${mergeMode ? "cp-btn-secondary" : "cp-btn-ghost"}`}
              onClick={() => {
                setMergeMode((prev) => !prev);
                setMergeSelectedIds([]);
                setMergeName("");
              }}
            >
              {mergeMode ? "取消合并" : "合并两块"}
            </button>
          )}
        </div>

        {mergeMode ? (
          <div className="cp-stack-sm">
            <p className="cp-help">
              在饼图或列表中任选 2 块，把它们组合成一块新的角色（比例自动相加）。
            </p>
            <div className="cp-row">
              <input
                type="text"
                className="cp-input cp-pie-inline-input"
                maxLength={12}
                placeholder="合并后的名称（如：休息与独处）"
                value={mergeName}
                onChange={(e) => setMergeName(e.target.value)}
              />
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                disabled={mergeSelectedIds.length !== 2}
                onClick={confirmMergeSlices}
              >
                确认合并
              </button>
            </div>
          </div>
        ) : (
          <div className="cp-stack-sm">
            {(() => {
              const unaddedRoles = PRESET_NEW_ROLES.filter(
                (role) => !currentSlices.some((s) => s.label === role),
              );
              return unaddedRoles.length > 0 ? (
                <div className="cp-pills" role="group" aria-label="快捷切开新角色">
                  {unaddedRoles.map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="cp-pill"
                      onClick={() => addPieSlice(role)}
                    >
                      + {role}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="cp-help">常用生活维度均已在圆盘中，可在下方输入自定义角色。</p>
              );
            })()}
            <div className="cp-row">
              <input
                type="text"
                className="cp-input cp-pie-inline-input"
                maxLength={12}
                placeholder="或输入自定义角色（如：散步）"
                value={customSliceName}
                onChange={(e) => setCustomSliceName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && customSliceName.trim()) {
                    e.preventDefault();
                    addPieSlice(customSliceName);
                  }
                }}
              />
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                disabled={!customSliceName.trim()}
                onClick={() => addPieSlice(customSliceName)}
              >
                切开新一块
              </button>
            </div>
          </div>
        )}
        {sliceNotice && <p className="cp-topic-slice-notice" role="status">{sliceNotice}</p>}
      </div>

      {/* Matching Perfectionism Evidence Card Bridge */}
      <div className="cp-ws-card-bridge">
        <span className="cp-help">配套循证练习卡</span>
        <AppLink
          className="cp-btn cp-btn-outline cp-btn-sm cp-ws-bridge-link"
          to="/companion/training?card_id=pp_value_basket"
        >
          别把全部自我价值都押在育儿一个篮子里 →
        </AppLink>
      </div>
    </section>
  );
}
