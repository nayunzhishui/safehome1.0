// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 工坊 3（微瑕实验对照尺）深化与沉淀触感互动模块：
// 深化：2 到 6 分不安阶梯拨盘与预期弹力尺；沉淀：预期到实际墨线落差尺 + 待补记原地滑块补录 + 完整保留既有证据本。

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import { nowIsoStamp, type ExperimentRecord } from "../perfectionismCloudSync";
import {
  EXPERIMENT_EXPECTANCY_PRINCIPLE,
  getExperimentLadderByStage,
  summarizeExperimentExpectancyGap,
  type ChildStageId,
  type ExperimentLadderBand,
  type ExperimentLadderItem,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface ExperimentTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface ExperimentTierToysProps {
  tier: Exclude<WorkshopTierKey, "l1">;
  childStage: ChildStageId;
  quietSafetyMode: boolean;
  currentTension: number;
  experimentRecords: ExperimentRecord[];
  onAdoptLadderExperiment: (item: ExperimentLadderItem) => void;
  onRestoreExperimentAndJump: (record: ExperimentRecord) => void;
  onAppendExperimentRecord?: (record: ExperimentRecord) => void;
  onUpdateExperimentRecord?: (id: string, patch: Partial<ExperimentRecord>) => void;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: Exclude<WorkshopTierKey, "l1">, stampCode?: string) => void;
  onPreviewChange?: (preview: ExperimentTierPreviewPayload) => void;
}

const DIAL_LEVELS = [2, 3, 4, 5, 6] as const;

function dialStopPosition(level: number): { x: number; y: number; angleDeg: number } {
  const ratio = (level - 2) / 4;
  // Sweep along an upper semicircle from -152 deg to -28 deg
  const angleDeg = -152 + ratio * 124;
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: 110 + Math.cos(rad) * 76,
    y: 96 + Math.sin(rad) * 76,
    angleDeg,
  };
}

export function ExperimentTierToys({
  tier,
  childStage,
  quietSafetyMode,
  currentTension,
  experimentRecords,
  onAdoptLadderExperiment,
  onRestoreExperimentAndJump,
  onAppendExperimentRecord,
  onUpdateExperimentRecord,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: ExperimentTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  const [dialLevel, setDialLevel] = useState<number>(3);
  const ladderBand: ExperimentLadderBand = dialLevel <= 3 ? "mild" : "moderate";

  const ladderData = useMemo(
    () => getExperimentLadderByStage(childStage, ladderBand),
    [childStage, ladderBand],
  );

  const [selectedItemId, setSelectedItemId] = useState<string>(
    () => ladderData.items[0]?.id || "",
  );
  const [customTitle, setCustomTitle] = useState<string>("");
  const [customWorry, setCustomWorry] = useState<string>("");
  const [useCustomSlip, setUseCustomSlip] = useState<boolean>(false);
  const [slipNotice, setSlipNotice] = useState<string>("");
  const [slipStamped, setSlipStamped] = useState<boolean>(false);

  // In-place pending actual score drafts
  const [inlineActualScores, setInlineActualScores] = useState<Record<string, number>>({});
  const [inlineActualNotes, setInlineActualNotes] = useState<Record<string, string>>({});
  const [completedNotice, setCompletedNotice] = useState<string>("");

  useEffect(() => {
    if (!ladderData.items.some((i) => i.id === selectedItemId) && ladderData.items[0]) {
      setSelectedItemId(ladderData.items[0].id);
    }
  }, [ladderData.items, selectedItemId]);

  const activePreset = useMemo(
    () => ladderData.items.find((i) => i.id === selectedItemId) || ladderData.items[0],
    [ladderData.items, selectedItemId],
  );

  const activeSlipItem = useMemo<ExperimentLadderItem>(() => {
    if (useCustomSlip && customTitle.trim()) {
      return {
        id: `custom-lad-${dialLevel}`,
        label: customTitle.trim(),
        worry: customWorry.trim() || "担心会引来埋怨或节奏全乱",
        defaultSeverity: dialLevel,
        defaultDistress: dialLevel,
      };
    }
    return {
      ...(activePreset || {
        id: "lad-fallback",
        label: "客厅留一点日常凌乱，今晚先不收完",
        worry: "心里发毛，觉得家里没收拾妥当",
        defaultSeverity: dialLevel,
        defaultDistress: dialLevel,
      }),
      defaultSeverity: dialLevel,
      defaultDistress: dialLevel,
    };
  }, [activePreset, customTitle, customWorry, dialLevel, useCustomSlip]);

  const expSummary = useMemo(
    () => summarizeExperimentExpectancyGap(experimentRecords),
    [experimentRecords],
  );

  const stageLabel =
    childStage === "preschool"
      ? "学龄前"
      : childStage === "primary"
        ? "小学"
        : childStage === "teen"
          ? "初高中"
          : "通用";

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l2") {
      onPreviewChange({
        headline: activeSlipItem.label,
        detail: `不安阶梯 ${dialLevel} / 10（试完仍带 2 到 3 分紧张也算赢）`,
        stampLabel: slipStamped ? "已存实验签" : "安全可试",
        stamped: slipStamped,
      });
    } else {
      onPreviewChange({
        headline:
          expSummary.avgExpected !== null && expSummary.avgActual !== null
            ? `预计 ${expSummary.avgExpected} → 实际 ${expSummary.avgActual}`
            : `待补记 ${expSummary.pendingCount} 条实验`,
        detail: expSummary.summaryText,
        stampLabel: expSummary.completedCount > 0 ? `现实证据 ${expSummary.completedCount} 条` : "沉淀回看",
        stamped: expSummary.completedCount > 0,
      });
    }
  }, [
    tier,
    activeSlipItem.label,
    dialLevel,
    slipStamped,
    expSummary.avgActual,
    expSummary.avgExpected,
    expSummary.completedCount,
    expSummary.pendingCount,
    expSummary.summaryText,
    onPreviewChange,
  ]);

  function handleSaveSlipOnly() {
    if (!activeSlipItem.label.trim()) return;
    if (onAppendExperimentRecord) {
      const isoNow = nowIsoStamp();
      onAppendExperimentRecord({
        id: `exp-lad-${Date.now()}`,
        source: "web",
        exp_id: "custom",
        label: activeSlipItem.label,
        worry: activeSlipItem.worry,
        actual: "",
        worry_scale: dialLevel,
        actual_scale: null,
        note: `不安阶梯 ${dialLevel} 分实验签`,
        savedAt: isoNow,
        saved_at: isoNow,
      });
    }
    setSlipStamped(true);
    onCompleteStep("l2", "experiment_ladder_save");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.6 } });
    }
    setSlipNotice("已撕下并存进你的现实证据单，做完后可到「沉淀」原地滑动补记。");
  }

  function handleInlineComplete(rec: ExperimentRecord) {
    const score = inlineActualScores[rec.id] ?? Math.min(2, rec.worry_scale);
    const note = (inlineActualNotes[rec.id] || "").trim();
    if (onUpdateExperimentRecord) {
      onUpdateExperimentRecord(rec.id, {
        actual_scale: score,
        actual: note || rec.actual || `实际难受度 ${score} 分，比想象更可控`,
        updatedAt: nowIsoStamp(),
      });
    }
    onCompleteStep("l3", "experiment_inline_complete");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.45 } });
    }
    const gap = rec.worry_scale - score;
    setCompletedNotice(
      gap > 0
        ? `已补记「${rec.label}」：担心 ${rec.worry_scale} → 实际 ${score}（轻了 ${gap} 分）。`
        : `已补记「${rec.label}」事后真实感受（${score} / 10）。`,
    );
  }

  if (tier === "l2") {
    const pointerPos = dialStopPosition(dialLevel);
    return (
      <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        {/* 1. Interactive 2-6 Semicircular Ladder Dial */}
        <div className="s17-w15-dial-stage">
          <div className="cp-row-between">
            <span className="cp-label">不安阶梯拨盘（{stageLabel}适用，2 到 6 分安全松动）</span>
            <InkStampSeal
              label={dialLevel <= 3 ? "轻度起步" : "中度进阶"}
              tone="celadon"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>

          <div className="s17-w15-dial-layout">
            <svg className="s17-w15-dial-svg" viewBox="0 0 220 130" role="img" aria-label={`当前不安阶梯 ${dialLevel} 分`}>
              {/* Mild zone arc (2-3) */}
              <path
                d="M 43 60 A 76 76 0 0 1 110 20"
                fill="none"
                stroke="var(--cp-teal-wash)"
                strokeWidth="12"
                strokeLinecap="round"
              />
              {/* Moderate zone arc (4-6) */}
              <path
                d="M 110 20 A 76 76 0 0 1 177 60"
                fill="none"
                stroke="var(--cp-warm-soft)"
                strokeWidth="12"
                strokeLinecap="round"
              />
              {/* Pointer needle */}
              <line
                x1="110"
                y1="96"
                x2={pointerPos.x.toFixed(1)}
                y2={pointerPos.y.toFixed(1)}
                stroke="var(--cp-primary)"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <circle cx="110" cy="96" r="6" fill="var(--cp-primary)" />
              {/* Discrete interactive detents */}
              {DIAL_LEVELS.map((lvl) => {
                const pos = dialStopPosition(lvl);
                const active = dialLevel === lvl;
                return (
                  <g
                    key={lvl}
                    className="s17-w15-dial-stop"
                    role="button"
                    tabIndex={0}
                    aria-label={`选择不安阶梯 ${lvl} 分`}
                    aria-pressed={active}
                    onClick={() => {
                      setDialLevel(lvl);
                      setSlipStamped(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setDialLevel(lvl);
                        setSlipStamped(false);
                      }
                    }}
                  >
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={active ? 12 : 9}
                      fill={active ? "var(--cp-primary)" : "var(--cp-surface)"}
                      stroke={lvl <= 3 ? "var(--cp-primary)" : "var(--cp-warm-line)"}
                      strokeWidth="1.8"
                    />
                    <text
                      x={pos.x}
                      y={pos.y + 4}
                      textAnchor="middle"
                      className={`s17-w15-dial-num${active ? " is-active" : ""}`}
                    >
                      {lvl}
                    </text>
                  </g>
                );
              })}
              <text x="110" y="119" textAnchor="middle" className="s17-w15-dial-readout">
                不安 {dialLevel} 分
              </text>
            </svg>

            {/* Live Elastic Expectation Safe Zone Bar */}
            <div className="s17-w15-elastic-box">
              <div className="cp-row-between">
                <strong className="s17-w15-elastic-title">预期弹力安全区</strong>
                <span className="cp-help cp-tabular">目标 {dialLevel} / 10</span>
              </div>
              <div className="s17-w15-elastic-track" aria-hidden="true">
                <div className="s17-w15-elastic-safe-zone" style={{ width: "36%" }} />
                <div
                  className="s17-w15-elastic-marker"
                  style={{ left: `${Math.min(92, dialLevel * 10)}%` }}
                />
              </div>
              <div className="cp-row-between">
                <span className="cp-help">青瓷区：2 到 3 分紧张也算赢</span>
                <span className="cp-help cp-tabular">
                  {dialLevel <= 3 ? "轻度安全落点" : "中度进阶落点"}
                </span>
              </div>
              <p className="cp-help">{EXPERIMENT_EXPECTANCY_PRINCIPLE}</p>
              <div className="cp-pills" role="group" aria-label="快捷切换不安阶梯刻度">
                {DIAL_LEVELS.map((lvl) => (
                  <button
                    key={`btn-${lvl}`}
                    type="button"
                    className={`cp-pill${dialLevel === lvl ? " is-active" : ""}`}
                    aria-pressed={dialLevel === lvl}
                    onClick={() => {
                      setDialLevel(lvl);
                      setSlipStamped(false);
                    }}
                  >
                    {lvl} 分（{lvl <= 3 ? "轻度" : "中度"}）
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 2. Tactile Preset Slips + Quick Custom Input */}
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <span className="cp-label">挑一张现成实验签（{ladderData.rangeLabel}）</span>
            <button
              type="button"
              className={`cp-pill${useCustomSlip ? " is-active" : ""}`}
              aria-pressed={useCustomSlip}
              onClick={() => setUseCustomSlip((prev) => !prev)}
            >
              {useCustomSlip ? "正在自写实验签" : "自己写一件"}
            </button>
          </div>

          {!useCustomSlip ? (
            <div className="s17-w15-slip-grid" role="group" aria-label="阶梯实验建议清单">
              {ladderData.items.map((item) => {
                const active = activePreset?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`s17-w15-choice-card${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedItemId(item.id);
                      setUseCustomSlip(false);
                      setSlipStamped(false);
                    }}
                  >
                    <strong>{item.label}</strong>
                    <span className="cp-help">常见担心：{item.worry}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="cp-stack-sm">
              <input
                type="text"
                className="cp-input"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="写一件不伤安全的低后果小事（例如：今晚只提醒一次整理书包）"
                aria-label="自定义阶梯实验小事"
              />
              <input
                type="text"
                className="cp-input"
                value={customWorry}
                onChange={(e) => setCustomWorry(e.target.value)}
                placeholder="你最担心会发生什么（可选）"
                aria-label="自定义阶梯实验担心"
              />
            </div>
          )}
        </div>

        {/* 3. Tear-Off Experiment Ticket */}
        <div className="s17-w15-ticket">
          <div className="cp-row-between">
            <span className="s17-w15-ticket-kicker">可撕下微瑕实验签</span>
            <InkStampSeal
              label="试完即算赢"
              sublabel={`${dialLevel} 分档`}
              stamped={slipStamped}
              tone="celadon"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>
          <strong className="s17-w15-ticket-title">{activeSlipItem.label}</strong>
          <p className="cp-help">事前担心：{activeSlipItem.worry}</p>
          <div className="cp-row cp-row-tight">
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => {
                onAdoptLadderExperiment(activeSlipItem);
                onCompleteStep("l2", "experiment_ladder_adopt");
              }}
            >
              带入对照尺立刻试
            </button>
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              onClick={handleSaveSlipOnly}
            >
              先存进实验单，做完再补记
            </button>
          </div>
          {slipNotice ? (
            <p className="cp-ws-inline-notice" role="status" aria-live="polite">
              {slipNotice}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  // ==================== L3: 沉淀 墨线落差对照尺 + 原地补记 + 完整保留既有证据本 ====================
  return (
    <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
      <InkParticleCanvas
        ref={particleRef}
        quietSafetyMode={quietSafetyMode}
        currentTension={currentTension}
      />

      {/* Preserved 3-Column Metrics */}
      <div className="cp-ws-metric-strip">
        <div className="cp-ws-metric-cell">
          <span className="cp-help">已完成核对</span>
          <strong className="cp-tabular">{expSummary.completedCount} 次</strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">平均预计 / 实际</span>
          <strong className="cp-tabular">
            {expSummary.avgExpected !== null && expSummary.avgActual !== null
              ? `${expSummary.avgExpected} → ${expSummary.avgActual}`
              : "待补记"}
          </strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">待补记事后</span>
          <strong className="cp-tabular">{expSummary.pendingCount} 条</strong>
        </div>
      </div>

      <p className="cp-ws-lead-summary">{expSummary.summaryText}</p>

      {/* NEW Visual Centerpiece: 墨线落差对照尺 */}
      {expSummary.completedItems.length > 0 ? (
        <div className="s17-w15-ruler-card">
          <div className="cp-row-between">
            <span className="cp-label">预期到实际墨线落差尺</span>
            <span className="cp-help">空心点为预计担心，实心青瓷点为真实结果</span>
          </div>
          <div className="s17-w15-ruler-axis" aria-hidden="true">
            <span>0 平静</span>
            <span>5 发毛</span>
            <span>10 最坏预期</span>
          </div>
          <div className="s17-w15-ruler-rows">
            {expSummary.completedItems.slice(0, 6).map((rec) => {
              const expectedPct = Math.max(2, Math.min(98, rec.worry_scale * 10));
              const actualPct = Math.max(2, Math.min(98, (rec.actual_scale ?? 0) * 10));
              const leftPct = Math.min(expectedPct, actualPct);
              const spanWidth = Math.max(2, Math.abs(expectedPct - actualPct));
              return (
                <div key={`ruler-${rec.id}`} className="s17-w15-ruler-row">
                  <div className="cp-row-between">
                    <span className="s17-w15-ruler-label">{rec.label}</span>
                    <span className="cp-help cp-tabular">
                      预计 {rec.worry_scale} → 实际 {rec.actual_scale}
                      {rec.gap > 0 ? `（轻了 ${rec.gap} 分）` : ""}
                    </span>
                  </div>
                  <div className="s17-w15-ruler-track" aria-hidden="true">
                    <div
                      className={`s17-w15-ruler-bridge${rec.gap >= 0 ? " is-relief" : ""}`}
                      style={{ left: `${leftPct}%`, width: `${spanWidth}%` }}
                    />
                    <span
                      className="s17-w15-ruler-dot is-expected"
                      style={{ left: `${expectedPct}%` }}
                      title={`预计 ${rec.worry_scale} 分`}
                    />
                    <span
                      className="s17-w15-ruler-dot is-actual"
                      style={{ left: `${actualPct}%` }}
                      title={`实际 ${rec.actual_scale} 分`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Pending Experiments: In-Place Slide-to-Complete + Preserved Jump Back */}
      {expSummary.pendingItems.length > 0 ? (
        <div className="cp-ws-section-flat">
          <span className="cp-label">等待补记事后结果（可原地拖动滑块补录，也可切回对照尺）</span>
          <div className="cp-ws-flat-list">
            {expSummary.pendingItems.map((rec) => {
              const draftScore = inlineActualScores[rec.id] ?? Math.min(2, rec.worry_scale);
              const draftNote = inlineActualNotes[rec.id] ?? "";
              return (
                <div key={rec.id} className="cp-ws-flat-row s17-w15-pending-card">
                  <div className="cp-row-between">
                    <strong>{rec.label}</strong>
                    <span className="cp-help cp-tabular">事前担心 {rec.worry_scale} / 10</span>
                  </div>
                  {rec.worry ? <p className="cp-help">当时担心：{rec.worry}</p> : null}

                  {onUpdateExperimentRecord ? (
                    <div className="s17-w15-inline-complete">
                      <div className="cp-row-between">
                        <label className="cp-help" htmlFor={`inline-act-${rec.id}`}>
                          原地补记事后实际难受度
                        </label>
                        <strong className="cp-tabular s17-w15-actual-readout">
                          实际 {draftScore} / 10
                        </strong>
                      </div>
                      <input
                        id={`inline-act-${rec.id}`}
                        type="range"
                        min={0}
                        max={10}
                        step={1}
                        className="cp-range"
                        value={draftScore}
                        onChange={(e) =>
                          setInlineActualScores((prev) => ({
                            ...prev,
                            [rec.id]: Number(e.target.value),
                          }))
                        }
                      />
                      <input
                        type="text"
                        className="cp-input"
                        value={draftNote}
                        onChange={(e) =>
                          setInlineActualNotes((prev) => ({
                            ...prev,
                            [rec.id]: e.target.value,
                          }))
                        }
                        placeholder="写一句实际发生了什么（可选，如：没人提起这件事）"
                        aria-label="事后实际发生情况"
                      />
                      <div className="cp-row cp-row-tight">
                        <button
                          type="button"
                          className="cp-btn cp-btn-secondary cp-btn-sm"
                          onClick={() => handleInlineComplete(rec)}
                        >
                          落印完成核对
                        </button>
                        <button
                          type="button"
                          className="cp-btn cp-btn-ghost cp-btn-sm"
                          onClick={() => onRestoreExperimentAndJump(rec)}
                        >
                          一键切回对照尺
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="cp-row">
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                        onClick={() => onRestoreExperimentAndJump(rec)}
                      >
                        一键切回补记事后结果
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {completedNotice ? (
            <p className="cp-ws-inline-notice" role="status" aria-live="polite">
              {completedNotice}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Preserved Complete Evidence Book List */}
      {expSummary.completedItems.length > 0 ? (
        <div className="cp-ws-section-flat">
          <span className="cp-label">我的现实证据本（预计 vs 实际）</span>
          <div className="cp-ws-flat-list">
            {expSummary.completedItems.map((rec) => (
              <div key={rec.id} className="cp-ws-flat-row">
                <div className="cp-row-between">
                  <strong>{rec.label}</strong>
                  <span className="cp-ws-delta-tag is-down cp-tabular">
                    担心 {rec.worry_scale} → 实际 {rec.actual_scale}
                    {rec.gap > 0 ? `（轻了 ${rec.gap} 分）` : ""}
                  </span>
                </div>
                {rec.worry ? <p className="cp-help">事前担心：{rec.worry}</p> : null}
                {rec.actual ? <p className="cp-topic-snapshot-note">实际发生：{rec.actual}</p> : null}
              </div>
            ))}
          </div>
          <div className="cp-row cp-row-tight">
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              onClick={() => {
                onCompleteStep("l3", "experiment_evidence_review");
                if (!isQuietLocked) {
                  particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.5 } });
                }
                setCompletedNotice("已记为一次现实证据回看。");
              }}
            >
              记为一次现实证据回看
            </button>
            {completedNotice && expSummary.pendingItems.length === 0 ? (
              <span className="cp-help" role="status">
                {completedNotice}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {expSummary.totalCount === 0 ? (
        <div className="cp-row">
          <button
            type="button"
            className="cp-btn cp-btn-secondary cp-btn-sm"
            onClick={() => onSwitchTier("l1")}
          >
            去「入门」立下第一个安全小实验
          </button>
        </div>
      ) : null}
    </div>
  );
}
