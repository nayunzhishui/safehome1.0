// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 工坊 9（低风险放手分工小约定）全三阶触感互动模块（E-134）：
// 严格单人私密、绝不推伴侣、绝不打分；顶部家暴与胁迫硬排除开关直连 /emergency 与 DK-09 四条官方热线；
// 入门：交接天平 & 15-30 分钟喘息沙漏（含「暂无人可交接」自我降级方案）+ 锁定 1 条底线印章；
// 深化：事后轻复盘三态印章台（守住底线没返工 / 多歇了十分钟 / 改做自我降级）；
// 沉淀：弹性分工手账卡片集 + 累计安全喘息分钟数汇总（无连胜、无评判，完整保留 prevention_notes）。

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../../router";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import { nowIsoStamp, type PreventionNoteRecord } from "../perfectionismCloudSync";
import {
  buildHandoffBookSummary,
  buildHandoffNonBlamePhrase,
  canProceedHandoff,
  DK09_OFFICIAL_HOTLINES,
  getHandoffCandidatesForStage,
  HANDOFF_ALLOW_DIFF_PRESETS,
  HANDOFF_BOTTOM_LINE_PRESETS,
  HANDOFF_EMERGENCY_URL,
  HANDOFF_REST_PRESETS,
  HANDOFF_SOLO_DEFER_OPTIONS,
  HANDOFF_SOLO_FALLBACK_LABEL,
  type ChildStageId,
  type HandoffReviewStatusKey,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface HandoffTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface HandoffTierToysProps {
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  quietSafetyMode: boolean;
  currentTension: number;
  handoffSafetyConfirmed: boolean;
  onChangeHandoffSafetyConfirmed: (value: boolean) => void;
  preventionNotes: PreventionNoteRecord[];
  onAppendPreventionNote: (record: PreventionNoteRecord) => void;
  onUpdatePreventionNote: (id: string, patch: Partial<PreventionNoteRecord>) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: WorkshopTierKey, stampCode?: string) => void;
  onPreviewChange?: (preview: HandoffTierPreviewPayload) => void;
}

const BREATHER_MINUTES = [15, 20, 25, 30] as const;

const EDITORIAL_STAMPS: readonly {
  key: HandoffReviewStatusKey;
  shortTitle: string;
  fullLabel: string;
  tone: "celadon" | "vermilion" | "ink";
}[] = [
  {
    key: "held_line",
    shortTitle: "守住底线没返工",
    fullLabel: "守住底线没返工",
    tone: "celadon",
  },
  {
    key: "rested_ten_min",
    shortTitle: "多歇了十分钟",
    fullLabel: "中途想接手但多歇了十分钟",
    tone: "vermilion",
  },
  {
    key: "switched_solo",
    shortTitle: "改做自我降级",
    fullLabel: "暂不适合交接改做自我降级",
    tone: "ink",
  },
];

function extractBreatherMinutes(restPlan: string): number {
  const text = String(restPlan || "");
  if (!text.trim()) return 0;
  const digitMatch = text.match(/(\d{1,2})\s*分钟/);
  if (digitMatch) {
    const parsed = Number(digitMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 5 && parsed <= 60) return parsed;
  }
  if (/三十/.test(text)) return 30;
  if (/二十五/.test(text)) return 25;
  if (/二十/.test(text)) return 20;
  if (/十五/.test(text)) return 15;
  if (/十/.test(text)) return 10;
  return 20;
}

export function HandoffTierToys({
  tier,
  childStage,
  quietSafetyMode,
  currentTension,
  handoffSafetyConfirmed,
  onChangeHandoffSafetyConfirmed,
  preventionNotes,
  onAppendPreventionNote,
  onUpdatePreventionNote,
  onCopyText,
  copiedKey,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: HandoffTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  const handoffCandidates = useMemo(() => getHandoffCandidatesForStage(childStage), [childStage]);
  const [handoffSoloFallback, setHandoffSoloFallback] = useState<boolean>(false);
  const [handoffTask, setHandoffTask] = useState<string>(() => handoffCandidates[0] || "");
  const [handoffBottomLine, setHandoffBottomLine] = useState<string>(
    HANDOFF_BOTTOM_LINE_PRESETS[0],
  );
  const [bottomLineLocked, setBottomLineLocked] = useState<boolean>(true);
  const [handoffAllowDiff, setHandoffAllowDiff] = useState<string>(HANDOFF_ALLOW_DIFF_PRESETS[0]);
  const [breatherMinutes, setBreatherMinutes] = useState<number>(20);
  const [handoffRestPlan, setHandoffRestPlan] = useState<string>(HANDOFF_REST_PRESETS[0]);
  const [handoffStatusMsg, setHandoffStatusMsg] = useState<string>("");

  useEffect(() => {
    if (handoffSoloFallback) {
      setHandoffTask(HANDOFF_SOLO_DEFER_OPTIONS[0]);
    } else if (handoffCandidates[0]) {
      setHandoffTask(handoffCandidates[0]);
    }
  }, [childStage, handoffSoloFallback, handoffCandidates]);

  const handoffUnlocked = canProceedHandoff(handoffSafetyConfirmed);

  const restPlanWithMinutes = useMemo(() => {
    const clean = handoffRestPlan.trim();
    if (!clean) return `独处安静歇满 ${breatherMinutes} 分钟`;
    if (/\d+\s*分钟|十五分钟|二十分钟|二十五分钟|三十分钟/.test(clean)) {
      return clean;
    }
    return `${clean}（约 ${breatherMinutes} 分钟）`;
  }, [handoffRestPlan, breatherMinutes]);

  const handoffPhrase = useMemo(
    () =>
      buildHandoffNonBlamePhrase({
        taskTitle: handoffTask,
        bottomLine: handoffBottomLine,
        allowDiff: handoffAllowDiff,
        restPlan: restPlanWithMinutes,
        soloFallback: handoffSoloFallback,
      }),
    [handoffTask, handoffBottomLine, handoffAllowDiff, restPlanWithMinutes, handoffSoloFallback],
  );

  const handoffSummary = useMemo(() => buildHandoffBookSummary(preventionNotes), [preventionNotes]);

  const accumulatedBreatherMinutes = useMemo(
    () =>
      handoffSummary.items.reduce(
        (sum, item) => sum + extractBreatherMinutes(item.restPlan),
        0,
      ),
    [handoffSummary.items],
  );

  // Scale equilibrium tilt (-7deg waiting -> 0deg balanced)
  const scaleBalanced =
    handoffUnlocked && Boolean(handoffTask.trim()) && (handoffSoloFallback || bottomLineLocked);
  const scaleTiltDeg = scaleBalanced ? 0 : -6;
  const sandFillRatio = (breatherMinutes - 15) / 15; // 0..1 across 15..30 min

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l1") {
      onPreviewChange({
        headline: !handoffUnlocked
          ? "先确认沟通安全、无暴力或胁迫担忧"
          : handoffTask.trim() || "挑一件低风险小事留出喘息时间",
        detail: !handoffUnlocked
          ? "单人私密梳理，绝不推送他人、绝不打分"
          : `已为自己预留 ${breatherMinutes} 分钟喘息沙漏`,
        stampLabel: !handoffUnlocked
          ? "安全前提"
          : handoffSoloFallback
            ? "自我降级"
            : bottomLineLocked
              ? "守住 1 条底线"
              : "待锁底线",
        stamped: handoffUnlocked && scaleBalanced,
      });
      return;
    }
    if (tier === "l2") {
      const reviewed = handoffSummary.items.filter((i) => Boolean(i.reviewStatus)).length;
      onPreviewChange({
        headline:
          handoffSummary.totalCount > 0
            ? `已为 ${reviewed} / ${handoffSummary.totalCount} 条小约定盖下事后复盘印`
            : "事后轻复盘三态印章台",
        detail: "只看自己有没有多歇一会儿，绝不给家人打分",
        stampLabel: reviewed > 0 ? "已轻复盘" : "待落印",
        stamped: reviewed > 0,
      });
      return;
    }
    onPreviewChange({
      headline:
        accumulatedBreatherMinutes > 0
          ? `累计为自己留出约 ${accumulatedBreatherMinutes} 分钟安心喘息`
          : "弹性分工手账卡片集",
      detail: `共 ${handoffSummary.totalCount} 条单人私密小约定（无连胜压力）`,
      stampLabel: handoffSummary.totalCount > 0 ? "留白在手" : "沉淀留档",
      stamped: handoffSummary.totalCount > 0,
    });
  }, [
    tier,
    handoffUnlocked,
    handoffTask,
    breatherMinutes,
    handoffSoloFallback,
    bottomLineLocked,
    scaleBalanced,
    handoffSummary.items,
    handoffSummary.totalCount,
    accumulatedBreatherMinutes,
    onPreviewChange,
  ]);

  function handleSelectBreatherMinutes(mins: number) {
    setBreatherMinutes(mins);
    setHandoffRestPlan((prev) => {
      if (/\d+\s*分钟/.test(prev)) {
        return prev.replace(/\d+\s*分钟/, `${mins} 分钟`);
      }
      if (/十五分钟|二十分钟|二十五分钟|三十分钟/.test(prev)) {
        return prev.replace(/十五分钟|二十分钟|二十五分钟|三十分钟/, `${mins} 分钟`);
      }
      return prev;
    });
  }

  function handleSaveHandoffPlan() {
    if (!handoffUnlocked) return;
    if (!handoffTask.trim()) {
      setHandoffStatusMsg("请先选一件低风险小事，或开启「暂无人可交接」自我降级方案。");
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendPreventionNote({
      id: `ho-${Date.now()}`,
      kind: "handoff",
      stage: childStage,
      task_title: handoffTask.trim(),
      bottom_line: handoffSoloFallback
        ? "今晚非必需家务安心延到明天"
        : handoffBottomLine.trim(),
      allow_diff: handoffSoloFallback
        ? "照顾好自己当晚电量优先"
        : handoffAllowDiff.trim(),
      handoff_phrase: handoffPhrase,
      rest_plan: restPlanWithMinutes,
      solo_fallback: handoffSoloFallback,
      review_status: "",
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onCompleteStep("l1", "handoff_scale_seal");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.5 } });
    }
    setHandoffStatusMsg("已单人私密保存这条放手分工小约定，绝不会推送给任何人。");
  }

  function handleStampReview(id: string, key: HandoffReviewStatusKey, label: string) {
    onUpdatePreventionNote(id, {
      review_status: key,
      updatedAt: nowIsoStamp(),
    });
    onCompleteStep("l2", "handoff_review_stamp");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.52, y: 0.48 } });
    }
    setHandoffStatusMsg(`已为这条小约定盖下「${label}」印章。`);
  }

  // ==================== TIER L1 ====================
  if (tier === "l1") {
    return (
      <div
        className="cp-stack cp-ws-tier-body s17-w15-ink-host"
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        {/* Mandatory Top Rigid Safety & DV/Coercion Hard-Exclude Strip -> DK-09 */}
        <div
          className="cp-exp-boundary-note s17-w610-dv-gate"
          role="region"
          aria-label="安全与家暴胁迫硬排除确认"
        >
          <div className="cp-row-between">
            <strong>第一步（必选确认）：安全与沟通前提核对</strong>
            <span className="cp-ws-soft-tag">单人私密 / 绝不推伴侣 / 绝不打分</span>
          </div>
          <p className="cp-experiment-boundary-copy">
            这项练习仅供你个人私密梳理，绝不会发送给伴侣或家人，也不给家人表现打分。如果你当前正面对家庭中的动手、威胁、控制或任何儿童安全担忧，请不要强行协商分工，先护住自己和孩子的安全。
          </p>
          <div className="cp-row cp-row-tight">
            <button
              type="button"
              className={`cp-btn cp-btn-sm ${
                handoffUnlocked ? "cp-btn-tonal" : "cp-btn-secondary"
              }`}
              aria-pressed={handoffUnlocked}
              onClick={() => onChangeHandoffSafetyConfirmed(!handoffSafetyConfirmed)}
            >
              {handoffUnlocked
                ? "已确认家庭沟通安全、无暴力或胁迫担忧"
                : "确认沟通安全且无暴力/胁迫担忧，继续梳理"}
            </button>
            <AppLink
              to={HANDOFF_EMERGENCY_URL}
              className="cp-btn cp-btn-ghost is-risk cp-btn-sm"
            >
              存在动手或安全担忧，立即前往安全支持 →
            </AppLink>
          </div>
          <div className="cp-ws-hotline-strip" aria-label="DK-09 官方求助热线">
            {DK09_OFFICIAL_HOTLINES.map((h) => (
              <a key={h.number} href={`tel:${h.number}`} className="cp-ws-hotline-chip">
                <strong>{h.number}</strong>
                <span>{h.name}</span>
              </a>
            ))}
          </div>
        </div>

        {!handoffUnlocked ? (
          <div className="cp-ws-section-flat" role="status" aria-live="polite">
            <p className="cp-help">
              完成上方安全前提确认后，下方「交接天平、只定 1 条底线与 15–30 分钟喘息沙漏」互动台会自动展开。若眼下暂无人可放心交接，确认安全后也可直接选择「将非必需家务延到明天」自我减负方案。
            </p>
          </div>
        ) : (
          <div className="cp-stack">
            {/* Tactile Centerpiece: 交接天平 & 15–30 分钟喘息沙漏 */}
            <div className="s17-w610-handoff-stage">
              <div className="cp-row-between">
                <span className="s17-w610-kicker">交接天平与 15–30 分钟喘息沙漏</span>
                <InkStampSeal
                  label={scaleBalanced ? "平衡松手" : "调平中"}
                  sublabel={`喘息 ${breatherMinutes} 分钟`}
                  stamped={scaleBalanced}
                  tone="celadon"
                  size="sm"
                  quietSafetyMode={quietSafetyMode}
                  currentTension={currentTension}
                />
              </div>

              <div className="s17-w610-scale-hourglass-grid">
                {/* Balance Scale SVG */}
                <div className="s17-w610-scale-card">
                  <svg
                    viewBox="0 0 240 132"
                    className="s17-w610-scale-svg"
                    role="img"
                    aria-label="放手分工与喘息时光平衡天平"
                  >
                    {/* Base pillar */}
                    <path
                      d="M 120 26 L 120 112 M 88 112 L 152 112"
                      stroke="var(--cp-ink-soft)"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <circle cx="120" cy="26" r="4.5" fill="var(--cp-primary)" />

                    {/* Tilting beam */}
                    <g
                      className="s17-w610-scale-beam"
                      style={
                        isQuietLocked
                          ? undefined
                          : { transform: `rotate(${scaleTiltDeg}deg)` }
                      }
                    >
                      <line
                        x1="38"
                        y1="38"
                        x2="202"
                        y2="38"
                        stroke="var(--cp-primary)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      />
                      {/* Left pan: Task */}
                      <line x1="50" y1="38" x2="36" y2="74" stroke="var(--cp-line)" strokeWidth="1.4" />
                      <line x1="50" y1="38" x2="64" y2="74" stroke="var(--cp-line)" strokeWidth="1.4" />
                      <path
                        d="M 28 74 Q 50 90 72 74 Z"
                        fill="var(--cp-warm-soft)"
                        stroke="var(--cp-warm-line)"
                        strokeWidth="1.4"
                      />
                      <text x="50" y="102" textAnchor="middle" className="s17-w610-scale-caption">
                        {handoffSoloFallback ? "家务延明天" : "交出一件小事"}
                      </text>

                      {/* Right pan: Breather */}
                      <line x1="190" y1="38" x2="176" y2="74" stroke="var(--cp-line)" strokeWidth="1.4" />
                      <line x1="190" y1="38" x2="204" y2="74" stroke="var(--cp-line)" strokeWidth="1.4" />
                      <path
                        d="M 168 74 Q 190 90 212 74 Z"
                        fill="var(--cp-teal-soft)"
                        stroke="var(--cp-teal-line)"
                        strokeWidth="1.4"
                      />
                      <text x="190" y="102" textAnchor="middle" className="s17-w610-scale-caption">
                        喘息 {breatherMinutes} 分钟
                      </text>
                    </g>
                  </svg>
                  <p className="cp-help">
                    {handoffSoloFallback
                      ? "先放过今晚非必需家务，同样是在帮自己托底。"
                      : "只守 1 条底线，把控制权交出去，换回一段完整喘息。"}
                  </p>
                </div>

                {/* 15-30 min Breather Hourglass Dial */}
                <div className="s17-w610-hourglass-card">
                  <svg
                    viewBox="0 0 84 110"
                    className="s17-w610-hourglass-svg"
                    role="img"
                    aria-label={`喘息沙漏 ${breatherMinutes} 分钟`}
                  >
                    <line x1="16" y1="12" x2="68" y2="12" stroke="var(--cp-warm-ink)" strokeWidth="2.4" strokeLinecap="round" />
                    <line x1="16" y1="98" x2="68" y2="98" stroke="var(--cp-warm-ink)" strokeWidth="2.4" strokeLinecap="round" />
                    <path
                      d="M 22 14 L 62 14 L 46 55 L 62 96 L 22 96 L 38 55 Z"
                      fill="var(--cp-surface)"
                      stroke="var(--cp-warm-line)"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    {/* Top sand */}
                    <polygon
                      points={`28,${24 + sandFillRatio * 14} 56,${24 + sandFillRatio * 14} 42,52`}
                      fill="var(--cp-warm-soft)"
                    />
                    {/* Bottom settled celadon breather sand */}
                    <polygon
                      points={`42,${74 - sandFillRatio * 14} ${26},${94} ${58},${94}`}
                      fill="var(--cp-teal-wash)"
                    />
                  </svg>
                  <div className="cp-stack-xs s17-w610-hourglass-controls">
                    <span className="cp-label">拨定喘息沙漏</span>
                    <div className="cp-pills" role="group" aria-label="选择 15 到 30 分钟喘息时长">
                      {BREATHER_MINUTES.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          className={`cp-pill cp-tabular${breatherMinutes === mins ? " is-active" : ""}`}
                          aria-pressed={breatherMinutes === mins}
                          onClick={() => handleSelectBreatherMinutes(mins)}
                        >
                          {mins} 分钟
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Step 1: Pick Low-Risk Task or Solo Fallback */}
            <div className="cp-ws-section-flat">
              <div className="cp-row-between">
                <span className="cp-label">挑一件不涉安全的低风险小事</span>
                <button
                  type="button"
                  className={`cp-pill${handoffSoloFallback ? " is-active" : ""}`}
                  aria-pressed={handoffSoloFallback}
                  onClick={() => setHandoffSoloFallback((prev) => !prev)}
                >
                  {HANDOFF_SOLO_FALLBACK_LABEL}
                </button>
              </div>

              <div className="cp-pills" role="group" aria-label="低风险分工候选">
                {(handoffSoloFallback ? HANDOFF_SOLO_DEFER_OPTIONS : handoffCandidates).map(
                  (cand) => (
                    <button
                      key={cand}
                      type="button"
                      className={`cp-pill${handoffTask === cand ? " is-active" : ""}`}
                      onClick={() => setHandoffTask(cand)}
                    >
                      {cand}
                    </button>
                  ),
                )}
              </div>
              <input
                type="text"
                className="cp-input"
                value={handoffTask}
                onChange={(e) => setHandoffTask(e.target.value)}
                placeholder="也可以自己写一件低风险小事或今晚延后的家务"
                aria-label="低风险小事内容"
              />
            </div>

            {!handoffSoloFallback ? (
              <>
                <div className="cp-ws-section-flat">
                  <div className="cp-row-between">
                    <label className="cp-label" htmlFor="handoff-bottom-line">
                      只锁 1 条底线（守住这条就算过关）
                    </label>
                    <button
                      type="button"
                      className={`cp-btn cp-btn-sm ${
                        bottomLineLocked ? "cp-btn-tonal" : "cp-btn-outline"
                      }`}
                      aria-pressed={bottomLineLocked}
                      onClick={() => {
                        setBottomLineLocked((prev) => {
                          const next = !prev;
                          if (next && !isQuietLocked) {
                            particleRef.current?.trigger({
                              kind: "warm-seal",
                              origin: { x: 0.72, y: 0.55 },
                            });
                          }
                          return next;
                        });
                      }}
                    >
                      {bottomLineLocked ? "已锁定 1 条底线印" : "点此锁定底线印"}
                    </button>
                  </div>
                  <div className="cp-pills" role="group" aria-label="底线参考">
                    {HANDOFF_BOTTOM_LINE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`cp-pill${handoffBottomLine === preset ? " is-active" : ""}`}
                        onClick={() => {
                          setHandoffBottomLine(preset);
                          setBottomLineLocked(true);
                        }}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    id="handoff-bottom-line"
                    type="text"
                    className="cp-input"
                    value={handoffBottomLine}
                    onChange={(e) => setHandoffBottomLine(e.target.value)}
                  />
                </div>

                <div className="cp-ws-section-flat">
                  <label className="cp-label" htmlFor="handoff-allow-diff">
                    容许不同做法（交出去后不站在旁边返工）
                  </label>
                  <div className="cp-pills" role="group" aria-label="容许不同做法参考">
                    {HANDOFF_ALLOW_DIFF_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`cp-pill${handoffAllowDiff === preset ? " is-active" : ""}`}
                        onClick={() => setHandoffAllowDiff(preset)}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    id="handoff-allow-diff"
                    type="text"
                    className="cp-input"
                    value={handoffAllowDiff}
                    onChange={(e) => setHandoffAllowDiff(e.target.value)}
                  />
                </div>
              </>
            ) : null}

            <div className="cp-ws-section-flat">
              <label className="cp-label" htmlFor="handoff-rest-plan">
                锁定属于我的 {breatherMinutes} 分钟喘息事
              </label>
              <div className="cp-pills" role="group" aria-label="喘息事参考">
                {HANDOFF_REST_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`cp-pill${handoffRestPlan === preset ? " is-active" : ""}`}
                    onClick={() => setHandoffRestPlan(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                id="handoff-rest-plan"
                type="text"
                className="cp-input"
                value={handoffRestPlan}
                onChange={(e) => setHandoffRestPlan(e.target.value)}
              />
            </div>

            {handoffPhrase ? (
              <div className="cp-ws-quote-preview">
                <div className="cp-row-between">
                  <span className="cp-help">
                    {handoffSoloFallback ? "给自己的减负许可句" : "非指责交接一句话"}
                  </span>
                  <button
                    type="button"
                    className="cp-topic-inline-action"
                    onClick={() => onCopyText("handoff-phrase-preview", handoffPhrase)}
                  >
                    {copiedKey === "handoff-phrase-preview" ? "已复制" : "复制这句"}
                  </button>
                </div>
                <p className="cp-quote-serif">“{handoffPhrase}”</p>
              </div>
            ) : null}

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleSaveHandoffPlan}
              >
                单人私密落印这条小约定
              </button>
            </div>
            {handoffStatusMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {handoffStatusMsg}
              </p>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  // ==================== TIER L2: 事后轻复盘三态印章台 ====================
  if (tier === "l2") {
    return (
      <div
        className="cp-stack cp-ws-tier-body s17-w15-ink-host"
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <div>
              <span className="cp-label">事后轻复盘三态印章台</span>
              <p className="cp-help">只替自己盖一枚真实松手印，绝不给伴侣或家人表现打分。</p>
            </div>
            <span className="cp-ws-soft-tag">单人私密</span>
          </div>

          {handoffSummary.items.length === 0 ? (
            <div className="cp-stack-sm">
              <p className="cp-help">
                先在「入门」存下一条低风险分工或自我降级小约定，事后再回来轻按三枚实体印章落印。
              </p>
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => onSwitchTier("l1")}
                >
                  回「入门」新建小约定
                </button>
              </div>
            </div>
          ) : (
            <div className="cp-stack-sm">
              {handoffSummary.items.map((item) => {
                const matchedStamp = EDITORIAL_STAMPS.find((s) => s.key === item.reviewStatus);
                return (
                  <article key={item.id} className="s17-w610-stamp-card">
                    <div className="cp-row-between">
                      <div>
                        <strong>{item.taskTitle}</strong>
                        <p className="cp-help cp-tabular">
                          {item.savedAt}
                          {item.restPlan ? ` / 喘息事：${item.restPlan}` : ""}
                        </p>
                      </div>
                      <InkStampSeal
                        label={matchedStamp ? matchedStamp.shortTitle : "待盖印"}
                        stamped={Boolean(matchedStamp)}
                        tone={matchedStamp ? matchedStamp.tone : "ink"}
                        size="sm"
                        quietSafetyMode={quietSafetyMode}
                        currentTension={currentTension}
                      />
                    </div>

                    <div
                      className="s17-w610-stamp-desk"
                      role="group"
                      aria-label={`为「${item.taskTitle}」盖下事后复盘印章`}
                    >
                      {EDITORIAL_STAMPS.map((st) => {
                        const active = item.reviewStatus === st.key;
                        return (
                          <button
                            key={st.key}
                            type="button"
                            className={`s17-w610-stamp-pad is-${st.tone}${
                              active ? " is-stamped" : ""
                            }`}
                            aria-pressed={active}
                            onClick={() => handleStampReview(item.id, st.key, st.shortTitle)}
                          >
                            <span className="s17-w610-stamp-pad-seal" aria-hidden="true">
                              印
                            </span>
                            <span className="s17-w610-stamp-pad-text">{st.shortTitle}</span>
                          </button>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {handoffStatusMsg ? (
            <p className="cp-ws-inline-notice" role="status">
              {handoffStatusMsg}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  // ==================== TIER L3: 弹性分工手账卡片集 ====================
  return (
    <div
      className="cp-stack cp-ws-tier-body s17-w15-ink-host"
      data-quiet-safety={isQuietLocked ? "true" : undefined}
    >
      <InkParticleCanvas
        ref={particleRef}
        quietSafetyMode={quietSafetyMode}
        currentTension={currentTension}
      />

      <div className="cp-ws-metric-strip">
        <div className="cp-ws-metric-cell">
          <span className="cp-help">累计小约定</span>
          <strong className="cp-tabular">{handoffSummary.totalCount} 条</strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">已验证可行</span>
          <strong className="cp-tabular">{handoffSummary.verifiedCount} 条</strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">累计留出喘息</span>
          <strong className="cp-tabular">
            {accumulatedBreatherMinutes > 0
              ? `约 ${accumulatedBreatherMinutes} 分钟`
              : `${handoffSummary.restCount} 次`}
          </strong>
        </div>
      </div>

      <p className="cp-ws-lead-summary">
        这里只帮你温和记录留给自己的喘息时光与顺手方案，不计连胜、不给任何家人表现打分。
      </p>

      {handoffSummary.items.length === 0 ? (
        <div className="cp-row">
          <button
            type="button"
            className="cp-btn cp-btn-secondary cp-btn-sm"
            onClick={() => onSwitchTier("l1")}
          >
            去「入门」写下第一条分工小册记录
          </button>
        </div>
      ) : (
        <div className="s17-w610-handoff-grid">
          {handoffSummary.items.map((item) => {
            const copyId = `ho-copy-${item.id}`;
            const mins = extractBreatherMinutes(item.restPlan);
            const matchedStamp = EDITORIAL_STAMPS.find((s) => s.key === item.reviewStatus);
            return (
              <article key={item.id} className="s17-w610-handoff-card">
                <div className="cp-row-between">
                  <strong>{item.taskTitle}</strong>
                  <InkStampSeal
                    label={matchedStamp ? matchedStamp.shortTitle : item.soloFallback ? "自我降级" : "待复盘"}
                    stamped={Boolean(matchedStamp || item.soloFallback)}
                    tone={matchedStamp ? matchedStamp.tone : "celadon"}
                    size="sm"
                    quietSafetyMode={quietSafetyMode}
                    currentTension={currentTension}
                  />
                </div>
                {item.bottomLine ? (
                  <p className="cp-help">唯一底线：{item.bottomLine}</p>
                ) : null}
                {item.handoffPhrase ? (
                  <p className="cp-quote-serif s17-w610-folio-quote">“{item.handoffPhrase}”</p>
                ) : null}
                {item.restPlan ? (
                  <p className="cp-help">
                    留给自己的喘息（约 {mins} 分钟）：{item.restPlan}
                  </p>
                ) : null}
                <div className="cp-row-between">
                  <span className="cp-help cp-tabular">{item.savedAt}</span>
                  {item.handoffPhrase ? (
                    <button
                      type="button"
                      className="cp-topic-inline-action"
                      onClick={() => {
                        onCopyText(copyId, item.handoffPhrase);
                        onCompleteStep("l3", "handoff_book_copy");
                        if (!isQuietLocked) {
                          particleRef.current?.trigger({
                            kind: "celadon-spark",
                            origin: { x: 0.65, y: 0.45 },
                          });
                        }
                      }}
                    >
                      {copiedKey === copyId ? "已复制" : "复制交接句"}
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
