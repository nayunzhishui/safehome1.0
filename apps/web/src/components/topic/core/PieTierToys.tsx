// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 工坊 1（自我价值饼图）深化与沉淀触感互动模块：
// 深化：一周宣纸时间格与 15 分钟切片拖放落印；沉淀：双饼图水墨拉帘滑块 + 完整保留跨日快照对照。

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  InkCurtainCompare,
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import { PIE_SLICE_PALETTE, type PieSlice, type PieSnapshot } from "../ValuePieWorkshop";
import type { IfThenAnchorRecord } from "../perfectionismCloudSync";
import {
  PIE_MICRO_BUDGET_DAYS,
  buildPieMicroBudgetAnchor,
  buildPieSnapshotComparison,
  extractNonParentingCandidates,
  getMicroBudgetSuggestionsForRole,
  type ParsedPieSliceWeight,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface PieTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface PieTierToysProps {
  tier: Exclude<WorkshopTierKey, "l1">;
  quietSafetyMode: boolean;
  currentTension: number;
  nowSlices: PieSlice[];
  easeSlices: PieSlice[];
  easeEdited: boolean;
  pieSnapshots: PieSnapshot[];
  ifThenAnchors: IfThenAnchorRecord[];
  onAppendIfThenAnchor: (anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string }) => void;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: Exclude<WorkshopTierKey, "l1">, stampCode?: string) => void;
  onPreviewChange?: (preview: PieTierPreviewPayload) => void;
}

const MUTED_INK_PALETTE = [
  "var(--cp-ink-soft)",
  "var(--cp-muted)",
  "var(--cp-border-strong)",
  "var(--cp-warm-line)",
  "var(--cp-control)",
  "var(--cp-line)",
  "var(--cp-ink-muted)",
  "var(--cp-teal-line)",
] as const;

const DAY_TIME_CUES: Record<string, string> = {
  今晚睡前: "夜灯渐静",
  明早出门前: "晨光微启",
  明天午休: "午间小憩",
  本周六下午: "周末半晌",
  本周日早晨: "清早留白",
};

function describePieWedge(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const sweep = Math.min(359.8, Math.max(0.6, endDeg - startDeg));
  const startRad = ((startDeg - 90) * Math.PI) / 180;
  const endRad = ((startDeg + sweep - 90) * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

function isParentingLabel(label: string): boolean {
  return /养育|育儿|陪娃|妈妈|父母角色/.test(label);
}

function MiniWedgeIcon({ color, pct }: { color: string; pct: number }) {
  const sweep = Math.max(42, Math.min(220, Math.round((Math.max(8, pct) / 100) * 320)));
  return (
    <svg className="s17-w15-mini-wedge" viewBox="0 0 28 28" width="24" height="24" aria-hidden="true">
      <circle cx="14" cy="14" r="11" fill="var(--cp-surface-soft)" stroke="var(--cp-line)" strokeWidth="1.2" />
      <path d={describePieWedge(14, 14, 10.5, 0, sweep)} fill={color} />
      <circle cx="14" cy="14" r="3.2" fill="var(--cp-surface)" />
    </svg>
  );
}

function CurtainPieDiagram({
  slices,
  dateLabel,
  modeLabel,
  tone,
}: {
  slices: ParsedPieSliceWeight[];
  dateLabel: string;
  modeLabel: string;
  tone: "before" | "after";
}) {
  const total = slices.reduce((acc, s) => acc + Math.max(0, s.pct), 0) || 100;
  const parentingSlice = slices.find((s) => isParentingLabel(s.label)) || slices[0];
  let cursor = 0;
  const arcs = slices.map((slice, idx) => {
    const startDeg = cursor;
    const sweepDeg = (Math.max(0, slice.pct) / total) * 360;
    const endDeg = startDeg + sweepDeg;
    cursor = endDeg;
    const fill =
      tone === "before"
        ? MUTED_INK_PALETTE[idx % MUTED_INK_PALETTE.length]
        : slice.color || PIE_SLICE_PALETTE[idx % PIE_SLICE_PALETTE.length];
    return {
      ...slice,
      fill,
      d: describePieWedge(88, 88, 72, startDeg, endDeg),
    };
  });

  return (
    <div className={`s17-w15-curtain-pane s17-w15-curtain-pane--${tone}`}>
      <div className="s17-w15-curtain-pane-head">
        <span className="s17-w15-curtain-badge">{tone === "before" ? "较早快照" : "较新快照"}</span>
        <span className="cp-help cp-tabular">
          {dateLabel}（{modeLabel}）
        </span>
      </div>

      <div className="s17-w15-curtain-body">
        <svg className="s17-w15-curtain-svg" viewBox="0 0 176 176" aria-hidden="true">
          <circle cx="88" cy="88" r="74" fill="var(--cp-surface-soft)" stroke="var(--cp-line)" strokeWidth="1" />
          {arcs.map((arc) => (
            <path
              key={`${tone}-${arc.id}-${arc.label}`}
              d={arc.d}
              fill={arc.fill}
              stroke="var(--cp-surface)"
              strokeWidth="1.6"
            />
          ))}
          <circle cx="88" cy="88" r="24" fill="var(--cp-surface)" stroke="var(--cp-line)" strokeWidth="1" />
          <text x="88" y="85" textAnchor="middle" className="s17-w15-pie-center-num">
            {parentingSlice ? `${parentingSlice.pct}%` : "100%"}
          </text>
          <text x="88" y="100" textAnchor="middle" className="s17-w15-pie-center-lbl">
            {parentingSlice ? parentingSlice.label.slice(0, 4) : "占比"}
          </text>
        </svg>

        <ul className="s17-w15-curtain-legend">
          {arcs.slice(0, 5).map((arc) => (
            <li key={`${tone}-lg-${arc.label}`} className="s17-w15-curtain-legend-item">
              <span className="s17-w15-legend-dot" style={{ background: arc.fill }} aria-hidden="true" />
              <span className="s17-w15-legend-label">{arc.label}</span>
              <strong className="cp-tabular">{arc.pct}%</strong>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function PieTierToys({
  tier,
  quietSafetyMode,
  currentTension,
  nowSlices,
  easeSlices,
  easeEdited,
  pieSnapshots,
  ifThenAnchors,
  onAppendIfThenAnchor,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: PieTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  const pieCandidates = useMemo(
    () => extractNonParentingCandidates(nowSlices, easeSlices, easeEdited),
    [nowSlices, easeSlices, easeEdited],
  );

  const sliceColorByLabel = useMemo(() => {
    const map: Record<string, string> = {};
    const combined = [...(easeEdited ? easeSlices : []), ...nowSlices];
    combined.forEach((s, idx) => {
      if (!map[s.label]) {
        map[s.label] = s.color || PIE_SLICE_PALETTE[idx % PIE_SLICE_PALETTE.length];
      }
    });
    return map;
  }, [easeEdited, easeSlices, nowSlices]);

  const [pieRole, setPieRole] = useState<string>(() => pieCandidates[0]?.label || "身体与休息");
  const [pieDay, setPieDay] = useState<string>(PIE_MICRO_BUDGET_DAYS[0]);
  const [placedSlots, setPlacedSlots] = useState<Record<string, string>>({});
  const [draggingRole, setDraggingRole] = useState<string | null>(null);
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);
  const [justStampedDay, setJustStampedDay] = useState<string>("");
  const [pieActivity, setPieActivity] = useState<string>(
    () => getMicroBudgetSuggestionsForRole(pieCandidates[0]?.label || "身体与休息")[0] || "",
  );
  const [pieSyncToAnchors, setPieSyncToAnchors] = useState<boolean>(true);
  const [pieStatusMsg, setPieStatusMsg] = useState<string>("");
  const [pieBaseIdx, setPieBaseIdx] = useState<number>(1);
  const [pieLatestIdx, setPieLatestIdx] = useState<number>(0);
  const [curtainReviewed, setCurtainReviewed] = useState<boolean>(false);

  useEffect(() => {
    if (!pieCandidates.some((c) => c.label === pieRole) && pieCandidates[0]) {
      const nextRole = pieCandidates[0].label;
      setPieRole(nextRole);
      setPieActivity(getMicroBudgetSuggestionsForRole(nextRole)[0] || "");
    }
  }, [pieCandidates, pieRole]);

  const pieBudgetAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "pie_l2_budget"),
    [ifThenAnchors],
  );

  const savedRoleByDay = useMemo(() => {
    const map: Record<string, string> = {};
    pieBudgetAnchors.forEach((item) => {
      const day = String(item.day_label || item.cadence || "").trim();
      const role = String(item.role || "").trim();
      if (day && role && !map[day]) {
        map[day] = role;
      }
    });
    return map;
  }, [pieBudgetAnchors]);

  const pieCompare = useMemo(
    () => buildPieSnapshotComparison(pieSnapshots, pieBaseIdx, pieLatestIdx),
    [pieSnapshots, pieBaseIdx, pieLatestIdx],
  );

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l2") {
      onPreviewChange({
        headline: `${pieDay} 给「${pieRole}」留 15 分钟`,
        detail: pieActivity.trim() || "拖放或轻点一块非育儿切片落进时间格",
        stampLabel: justStampedDay ? "留白 15 分" : "待落印",
        stamped: Boolean(justStampedDay || pieBudgetAnchors.length > 0),
      });
    } else {
      onPreviewChange({
        headline: pieCompare.available ? pieCompare.headline : "等待第二张价值饼图快照",
        detail: `已留存 ${pieCompare.snapshotCount} 张快照`,
        stampLabel: curtainReviewed ? "已对照" : "沉淀回看",
        stamped: curtainReviewed || pieCompare.available,
      });
    }
  }, [
    tier,
    pieDay,
    pieRole,
    pieActivity,
    justStampedDay,
    pieBudgetAnchors.length,
    pieCompare.available,
    pieCompare.headline,
    pieCompare.snapshotCount,
    curtainReviewed,
    onPreviewChange,
  ]);

  function getRoleColor(roleLabel: string, fallbackIndex = 0): string {
    return (
      sliceColorByLabel[roleLabel] ||
      PIE_SLICE_PALETTE[(fallbackIndex + 1) % PIE_SLICE_PALETTE.length]
    );
  }

  function placeRoleInDay(roleLabel: string, dayLabel: string, slotIndex: number) {
    setPieRole(roleLabel);
    setPieDay(dayLabel);
    setPlacedSlots((prev) => ({ ...prev, [dayLabel]: roleLabel }));
    setJustStampedDay(dayLabel);
    setPieActivity((prev) => {
      const suggestions = getMicroBudgetSuggestionsForRole(roleLabel);
      if (!prev.trim() || !suggestions.includes(prev)) {
        return suggestions[0] || prev;
      }
      return prev;
    });
    setPieStatusMsg(`已将「${roleLabel}」15 分钟切片放入「${dayLabel}」，微调小事即可落印保存。`);
    if (!isQuietLocked) {
      const originX = 0.16 + (slotIndex / Math.max(1, PIE_MICRO_BUDGET_DAYS.length - 1)) * 0.68;
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: originX, y: 0.44 } });
    }
  }

  function handleSavePieBudget() {
    const anchor = buildPieMicroBudgetAnchor({
      role: pieRole,
      activity: pieActivity,
      dayLabel: pieDay,
    });
    if (!anchor) {
      setPieStatusMsg("先选一块非育儿角色并填一件 15 分钟微预算小事。");
      return;
    }
    if (pieSyncToAnchors) {
      onAppendIfThenAnchor(anchor);
    }
    setPlacedSlots((prev) => ({ ...prev, [pieDay]: pieRole }));
    setJustStampedDay(pieDay);
    onCompleteStep("l2", "pie_budget_15m");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.55 } });
    }
    setPieStatusMsg(
      pieSyncToAnchors
        ? `已落印「${pieDay} 给 ${pieRole} 留 15 分钟」并同步写入情境锚点。`
        : `已落印这笔 15 分钟微预算，按自己的节奏轻松试一次。`,
    );
  }

  if (tier === "l2") {
    const activeColor = getRoleColor(pieRole, 1);
    return (
      <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        {/* 1. Tactile Non-Parenting Slice Tray */}
        <div className="cp-ws-section-flat s17-w15-stage">
          <div className="cp-row-between">
            <span className="cp-label">拖一块非育儿切片，放进本周宣纸时间格</span>
            <InkStampSeal
              label="留白 15 分"
              stamped={Boolean(justStampedDay || pieBudgetAnchors.length > 0)}
              tone="vermilion"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>
          <p className="cp-help">
            拖拽任意切片到下方时间格，或先点选切片再点时间格即可落印。
          </p>

          <div className="s17-w15-slice-tray" role="group" aria-label="可拖放的非育儿角色切片">
            {pieCandidates.map((cand, idx) => {
              const active = pieRole === cand.label;
              const color = getRoleColor(cand.label, idx);
              return (
                <button
                  key={cand.id}
                  type="button"
                  draggable={!isQuietLocked}
                  className={`s17-w15-slice-chip${active ? " is-active" : ""}${
                    draggingRole === cand.label ? " is-dragging" : ""
                  }`}
                  aria-pressed={active}
                  onDragStart={(e) => {
                    setDraggingRole(cand.label);
                    setPieRole(cand.label);
                    try {
                      e.dataTransfer.setData("text/plain", cand.label);
                      e.dataTransfer.effectAllowed = "copyMove";
                    } catch {
                      // Ignore restricted drag dataTransfer environments
                    }
                  }}
                  onDragEnd={() => {
                    setDraggingRole(null);
                    setDragOverDay(null);
                  }}
                  onClick={() => {
                    setPieRole(cand.label);
                    setPieActivity(getMicroBudgetSuggestionsForRole(cand.label)[0] || "");
                    setPieStatusMsg("");
                  }}
                >
                  <MiniWedgeIcon color={color} pct={cand.pct} />
                  <span className="s17-w15-slice-chip-text">
                    <strong>{cand.label}</strong>
                    <span className="cp-help cp-tabular">{cand.deltaLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 5-Card Interactive Rice-Paper Weekly Calendar Grid */}
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <span className="cp-label">宣纸周历时间格（点按或拖入切片落印）</span>
            <span className="cp-help">已选：{pieRole}</span>
          </div>
          <div className="s17-w15-cal-grid" role="group" aria-label="本周 15 分钟留白时间格">
            {PIE_MICRO_BUDGET_DAYS.map((day, idx) => {
              const isSelectedDay = pieDay === day;
              const snappedRole = placedSlots[day] || savedRoleByDay[day] || "";
              const isDropTarget = dragOverDay === day;
              const slotColor = snappedRole ? getRoleColor(snappedRole, idx) : activeColor;
              return (
                <button
                  key={day}
                  type="button"
                  className={[
                    "s17-w15-cal-slot",
                    isSelectedDay ? "is-selected" : "",
                    snappedRole ? "is-filled" : "",
                    isDropTarget ? "is-drop-target" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-pressed={isSelectedDay}
                  aria-label={`${day}${snappedRole ? `，已放入${snappedRole}` : "，点击放入当前切片"}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverDay !== day) setDragOverDay(day);
                  }}
                  onDragLeave={() => {
                    if (dragOverDay === day) setDragOverDay(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const droppedRole =
                      draggingRole ||
                      (() => {
                        try {
                          return e.dataTransfer.getData("text/plain");
                        } catch {
                          return "";
                        }
                      })() ||
                      pieRole;
                    setDraggingRole(null);
                    setDragOverDay(null);
                    placeRoleInDay(droppedRole, day, idx);
                  }}
                  onClick={() => placeRoleInDay(pieRole, day, idx)}
                >
                  <div className="s17-w15-cal-slot-top">
                    <span className="s17-w15-cal-day">{day}</span>
                    <span className="s17-w15-cal-cue">{DAY_TIME_CUES[day] || "十五分钟"}</span>
                  </div>
                  {snappedRole ? (
                    <div className="s17-w15-cal-wedge-badge">
                      <MiniWedgeIcon color={slotColor} pct={22} />
                      <span className="s17-w15-cal-role">{snappedRole}</span>
                    </div>
                  ) : (
                    <span className="s17-w15-cal-empty">放进 15 分钟</span>
                  )}
                  {justStampedDay === day ? (
                    <span className="s17-w15-cal-seal-mark" aria-hidden="true">
                      留白印
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Compact 1-Line Activity Picker & Save Bar */}
        <div className="cp-ws-section-flat s17-w15-commit-box">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="pie-l2-activity">
              {pieDay} 给「{pieRole}」的 15 分钟小事
            </label>
            <span className="s17-w15-slot-pill" style={{ borderColor: activeColor }}>
              15 分钟微预算
            </span>
          </div>
          <div className="cp-pills" role="group" aria-label="15 分钟微预算参考">
            {getMicroBudgetSuggestionsForRole(pieRole).map((item) => (
              <button
                key={item}
                type="button"
                className={`cp-pill${pieActivity === item ? " is-active" : ""}`}
                aria-pressed={pieActivity === item}
                onClick={() => setPieActivity(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <input
            id="pie-l2-activity"
            type="text"
            className="cp-input"
            value={pieActivity}
            onChange={(e) => setPieActivity(e.target.value)}
            placeholder="写一件 15 分钟纯粹为了自己舒服的小事"
          />

          <label className="cp-ws-check-row">
            <input
              type="checkbox"
              checked={pieSyncToAnchors}
              onChange={(e) => setPieSyncToAnchors(e.target.checked)}
            />
            <span>同步写入我的「如果-就」情境锚点，与小程序共享提醒</span>
          </label>

          <div className="cp-row cp-row-tight">
            <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSavePieBudget}>
              落印保存这 15 分钟微预算
            </button>
            <button
              type="button"
              className="cp-btn cp-btn-ghost cp-btn-sm"
              onClick={() => onSwitchTier("l1")}
            >
              回「入门」继续调饼图
            </button>
          </div>

          {pieStatusMsg ? (
            <p className="cp-ws-inline-notice" role="status" aria-live="polite">
              {pieStatusMsg}
            </p>
          ) : null}
        </div>

        {pieBudgetAnchors.length > 0 ? (
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">已存下的非育儿微预算</span>
              <span className="cp-help cp-tabular">{pieBudgetAnchors.length} 条</span>
            </div>
            <div className="cp-ws-flat-list">
              {pieBudgetAnchors.slice(0, 5).map((item) => (
                <div key={item.id} className="cp-ws-flat-row">
                  <strong>{item.trigger}</strong>
                  <p className="cp-help">{item.action}</p>
                  {item.plan_b ? <span className="cp-help">备选兜底：{item.plan_b}</span> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== L3: 沉淀 双饼图水墨拉帘滑块 + 完整保留跨日快照对照 ====================
  return (
    <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
      <InkParticleCanvas
        ref={particleRef}
        quietSafetyMode={quietSafetyMode}
        currentTension={currentTension}
      />

      <div className="cp-ws-section-flat">
        <div className="cp-row-between">
          <span className="cp-label">跨日期两张价值饼图水墨对照</span>
          <span className="cp-help cp-tabular">共留存 {pieCompare.snapshotCount} 张快照</span>
        </div>
        <p className="cp-ws-lead-summary">{pieCompare.headline}</p>

        {!pieCompare.available ? (
          <div className="s17-w15-empty-card">
            <p className="cp-help">
              保存两张不同日期的饼图快照后，这里会出现可拖拽的宣纸水墨拉帘，直观看见养育占比如何一点点松动。
            </p>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => onSwitchTier("l1")}
            >
              回到「入门」保存一张价值饼图快照
            </button>
          </div>
        ) : (
          <>
            {/* Interactive Ink Curtain Comparing Two SVG Pies */}
            {pieCompare.baseline && pieCompare.latest ? (
              <InkCurtainCompare
                before={
                  <CurtainPieDiagram
                    slices={pieCompare.baseline.slices}
                    dateLabel={pieCompare.baseline.dateLabel}
                    modeLabel={pieCompare.baseline.modeLabel}
                    tone="before"
                  />
                }
                after={
                  <CurtainPieDiagram
                    slices={pieCompare.latest.slices}
                    dateLabel={pieCompare.latest.dateLabel}
                    modeLabel={pieCompare.latest.modeLabel}
                    tone="after"
                  />
                }
                beforeLabel={`较早 ${pieCompare.baseline.dateLabel}`}
                afterLabel={`较新 ${pieCompare.latest.dateLabel}`}
                ariaLabel="拖动宣纸水墨拉帘对照两张价值饼图"
                quietSafetyMode={quietSafetyMode}
                currentTension={currentTension}
              />
            ) : null}

            {/* Clickable Date-Timeline Ink Pips */}
            <div className="s17-w15-timeline-strip" role="group" aria-label="快捷切换快照时间点">
              <span className="cp-help">时间轴圆点（点按切换较早或较新快照）：</span>
              <div className="s17-w15-pip-row">
                {pieCompare.snapshots.slice(0, 8).map((snap, idx) => {
                  const isBase = idx === pieCompare.baseIndex;
                  const isLatest = idx === pieCompare.latestIndex;
                  return (
                    <button
                      key={snap.id}
                      type="button"
                      className={`s17-w15-time-pip${isLatest ? " is-latest" : isBase ? " is-base" : ""}`}
                      aria-pressed={isBase || isLatest}
                      onClick={() => {
                        if (idx === pieCompare.latestIndex) return;
                        if (idx === pieCompare.baseIndex) {
                          setPieLatestIdx(idx);
                          setPieBaseIdx(pieCompare.latestIndex);
                        } else if (idx < pieCompare.baseIndex) {
                          setPieLatestIdx(idx);
                        } else {
                          setPieBaseIdx(idx);
                        }
                      }}
                    >
                      <span className="s17-w15-pip-dot" aria-hidden="true" />
                      <span className="cp-tabular">{snap.dateLabel}</span>
                      {isLatest ? <span className="s17-w15-pip-role">新</span> : null}
                      {isBase ? <span className="s17-w15-pip-role is-warm">早</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Preserved Exact Snapshot Selectors */}
            <div className="cp-ws-dual-selects">
              <div className="cp-field">
                <label className="cp-label" htmlFor="pie-l3-base">
                  较早对照快照
                </label>
                <select
                  id="pie-l3-base"
                  className="cp-input"
                  value={pieCompare.baseIndex}
                  onChange={(e) => setPieBaseIdx(Number(e.target.value))}
                >
                  {pieCompare.snapshots.map((snap, idx) => (
                    <option key={snap.id} value={idx}>
                      {snap.dateLabel}（{snap.modeLabel}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="cp-field">
                <label className="cp-label" htmlFor="pie-l3-latest">
                  较新对照快照
                </label>
                <select
                  id="pie-l3-latest"
                  className="cp-input"
                  value={pieCompare.latestIndex}
                  onChange={(e) => setPieLatestIdx(Number(e.target.value))}
                >
                  {pieCompare.snapshots.map((snap, idx) => (
                    <option key={snap.id} value={idx}>
                      {snap.dateLabel}（{snap.modeLabel}）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Preserved Percentage Delta Badges & Dual Bars */}
            <div className="cp-ws-compare-bars">
              {pieCompare.deltas.map((row) => (
                <div key={row.label} className="cp-ws-compare-item">
                  <div className="cp-row-between">
                    <strong>{row.label}</strong>
                    <span
                      className={`cp-ws-delta-tag cp-tabular${
                        row.direction === "up"
                          ? " is-up"
                          : row.direction === "down"
                            ? " is-down"
                            : ""
                      }`}
                    >
                      {row.basePct}% → {row.latestPct}%（{row.deltaText}）
                    </span>
                  </div>
                  <div className="cp-ws-dual-bar-group" aria-hidden="true">
                    <div className="cp-ws-dual-bar-row">
                      <span className="cp-help">较早</span>
                      <div className="cp-exp-gap-track">
                        <div
                          className="cp-ws-bar-fill is-warm"
                          style={{ width: `${Math.max(2, row.basePct)}%` }}
                        />
                      </div>
                      <span className="cp-help cp-tabular">{row.basePct}%</span>
                    </div>
                    <div className="cp-ws-dual-bar-row">
                      <span className="cp-help">较新</span>
                      <div className="cp-exp-gap-track">
                        <div
                          className="cp-ws-bar-fill is-celadon"
                          style={{ width: `${Math.max(2, row.latestPct)}%` }}
                        />
                      </div>
                      <span className="cp-help cp-tabular">{row.latestPct}%</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Preserved Snapshot Observations */}
            {(pieCompare.baseline?.note || pieCompare.latest?.note) ? (
              <div className="cp-ws-flat-list">
                {pieCompare.baseline?.note ? (
                  <div className="cp-ws-flat-row">
                    <span className="cp-help">较早观察（{pieCompare.baseline.dateLabel}）</span>
                    <p className="cp-topic-snapshot-note">{pieCompare.baseline.note}</p>
                  </div>
                ) : null}
                {pieCompare.latest?.note ? (
                  <div className="cp-ws-flat-row">
                    <span className="cp-help">较新观察（{pieCompare.latest.dateLabel}）</span>
                    <p className="cp-topic-snapshot-note">{pieCompare.latest.note}</p>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => {
                  setCurtainReviewed(true);
                  onCompleteStep("l3", "pie_curtain_review");
                  if (!isQuietLocked) {
                    particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.5 } });
                  }
                  setPieStatusMsg("已记下这次跨日期饼图回看。");
                }}
              >
                记下这次跨期回看
              </button>
              {curtainReviewed ? (
                <InkStampSeal
                  label="已照见松动"
                  tone="celadon"
                  size="sm"
                  quietSafetyMode={quietSafetyMode}
                  currentTension={currentTension}
                />
              ) : null}
              {pieStatusMsg ? (
                <span className="cp-help" role="status">
                  {pieStatusMsg}
                </span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
