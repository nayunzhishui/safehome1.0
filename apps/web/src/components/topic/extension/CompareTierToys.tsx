// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 工坊 8（刷群 60 秒降温断比较）全三阶触感互动模块（E-133）：
// P0-03 红线：心慌温度 >= 8 时同步触发纯白零粒子着陆锁 + DK-09 四条官方热线；
// 入门：0-10 温度滑轨 + 水墨滤镜 60 秒扣屏呼气环（噪声标签随呼气淡散）+ 现实切片翻卡 + 分层消息降噪；
// 深化：社媒噪声滤网滑杆（实时预览硬通知保留 vs 焦虑攀比帖退散）+ 减噪锚点落印；
// 沉淀：心慌退潮水位对比柱 + 原地补记滑杆与快捷分值按钮（完整保留 prevention_notes 断比较记录）。

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../../router";
import { triggerQuickCardModal } from "../../CompanionShell";
import {
  InkBreathWave,
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import {
  nowIsoStamp,
  type IfThenAnchorRecord,
  type PreventionNoteRecord,
} from "../perfectionismCloudSync";
import {
  buildCompareBoundaryAnchor,
  COMPARE_BOUNDARY_PRESETS,
  COMPARE_NEXT_STEP_PRESETS,
  COMPARE_NOISE_LAYERS,
  COMPARE_REALITY_CHECK_PRESETS,
  COMPARE_TRIGGER_SOURCES,
  DK09_OFFICIAL_HOTLINES,
  summarizeComparisonDrop,
  type ChildStageId,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface CompareTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface CompareTierToysProps {
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  quietSafetyMode: boolean;
  compareTemp: number;
  onChangeCompareTemp: (value: number) => void;
  preventionNotes: PreventionNoteRecord[];
  onAppendPreventionNote: (record: PreventionNoteRecord) => void;
  onUpdatePreventionNote: (id: string, patch: Partial<PreventionNoteRecord>) => void;
  ifThenAnchors: IfThenAnchorRecord[];
  onAppendIfThenAnchor: (anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string }) => void;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: WorkshopTierKey, stampCode?: string) => void;
  onPreviewChange?: (preview: CompareTierPreviewPayload) => void;
}

const SCORE_SCALE_0_TO_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const FLOATING_NOISE_TAGS: readonly string[] = [
  "别人家奥数进度",
  "全勤早读打卡",
  "满分考卷晒图",
  "报班超前清单",
  "同龄获奖截图",
  "升学焦虑热帖",
];

interface FeedPreviewItem {
  id: string;
  kind: "notice" | "noise";
  badge: string;
  text: string;
}

const GROUP_FEED_SAMPLES: readonly FeedPreviewItem[] = [
  {
    id: "feed-n1",
    kind: "notice",
    badge: "学校硬通知",
    text: "【班主任通知】明天 16:30 校门口错峰接送，请给孩子备好雨具。",
  },
  {
    id: "feed-x1",
    kind: "noise",
    badge: "晒娃攀比帖",
    text: "群友分享：寒假弯道超车每日加练三套卷清单，不跟就掉队了。",
  },
  {
    id: "feed-n2",
    kind: "notice",
    badge: "学校硬通知",
    text: "【教务提醒】本周四交体检回执单，语文朗读课文第 6 课。",
  },
  {
    id: "feed-x2",
    kind: "noise",
    badge: "排名焦虑闲聊",
    text: "热帖截图：隔壁班已经有十几个娃提前学完下学期内容了。",
  },
];

export function CompareTierToys({
  tier,
  childStage,
  quietSafetyMode,
  compareTemp,
  onChangeCompareTemp,
  preventionNotes,
  onAppendPreventionNote,
  onUpdatePreventionNote,
  ifThenAnchors,
  onAppendIfThenAnchor,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: CompareTierToysProps) {
  const highTempLocked = compareTemp >= 8;
  const effectiveQuiet = Boolean(quietSafetyMode || highTempLocked);
  const { isQuietLocked } = useQuietSafetyMotion(effectiveQuiet, compareTemp);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  // L1 state
  const [compareTrigger, setCompareTrigger] = useState<string>(COMPARE_TRIGGER_SOURCES[0]);
  const [compareReality, setCompareReality] = useState<string>(COMPARE_REALITY_CHECK_PRESETS[0]);
  const [compareNextStep, setCompareNextStep] = useState<string>(COMPARE_NEXT_STEP_PRESETS[0]);
  const [compareTimerRunning, setCompareTimerRunning] = useState<boolean>(false);
  const [compareSecondsLeft, setCompareSecondsLeft] = useState<number>(60);
  const [compareSkippedBreath, setCompareSkippedBreath] = useState<boolean>(false);
  const [compareGroundRunning, setCompareGroundRunning] = useState<boolean>(false);
  const [compareGroundLeft, setCompareGroundLeft] = useState<number>(60);
  const [sliceFlipped, setSliceFlipped] = useState<boolean>(false);

  // L2 state
  const [noiseFilterPct, setNoiseFilterPct] = useState<number>(70);
  const [compareSelectedRules, setCompareSelectedRules] = useState<string[]>([
    COMPARE_BOUNDARY_PRESETS[0],
  ]);
  const [compareCustomRule, setCompareCustomRule] = useState<string>("");
  const [boundaryStamped, setBoundaryStamped] = useState<boolean>(false);

  // L3 state
  const [compareStatusMsg, setCompareStatusMsg] = useState<string>("");

  useEffect(() => {
    if (!compareTimerRunning || highTempLocked) {
      if (highTempLocked && compareTimerRunning) setCompareTimerRunning(false);
      return;
    }
    const id = window.setInterval(() => {
      setCompareSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [compareTimerRunning, highTempLocked]);

  useEffect(() => {
    if (compareTimerRunning && compareSecondsLeft === 0) {
      setCompareTimerRunning(false);
      if (!isQuietLocked) {
        particleRef.current?.trigger({ kind: "mist-clear", origin: { x: 0.5, y: 0.35 } });
      }
    }
  }, [compareTimerRunning, compareSecondsLeft, isQuietLocked]);

  useEffect(() => {
    if (!compareGroundRunning) return;
    const id = window.setInterval(() => {
      setCompareGroundLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [compareGroundRunning]);

  useEffect(() => {
    if (compareGroundRunning && compareGroundLeft === 0) setCompareGroundRunning(false);
  }, [compareGroundRunning, compareGroundLeft]);

  const compareAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "compare_l2_boundary"),
    [ifThenAnchors],
  );
  const compareDropSummary = useMemo(
    () => summarizeComparisonDrop(preventionNotes),
    [preventionNotes],
  );

  const exhaleElapsed = 60 - compareSecondsLeft;
  const exhaleProgress = compareSkippedBreath
    ? 1
    : Math.min(1, Math.max(0, exhaleElapsed / 60));
  const noiseFadeOpacity = Number((0.86 - exhaleProgress * 0.7).toFixed(2));
  const cycleSecond = exhaleElapsed % 10;
  const isInhalePhase = compareTimerRunning && cycleSecond < 4;

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l1") {
      onPreviewChange({
        headline: highTempLocked
          ? `此刻心慌 ${compareTemp} / 10，先完成 1 分钟着陆暂停`
          : compareNextStep || "把手机反扣桌面，退回自家今晚这一小步",
        detail: highTempLocked
          ? "已自动开启纯白静音安全保护"
          : `触发源：${compareTrigger}（当前心慌 ${compareTemp} / 10）`,
        stampLabel: highTempLocked ? "先着陆" : compareSecondsLeft === 0 ? "已降温" : "扣屏降温",
        stamped: !highTempLocked && (compareSecondsLeft === 0 || compareSkippedBreath),
      });
      return;
    }
    if (tier === "l2") {
      onPreviewChange({
        headline: compareSelectedRules[0] || "只留学校硬通知，把攀比噪声滤淡",
        detail: `噪声滤网已调至 ${noiseFilterPct}%（已存 ${compareAnchors.length} 条边界锚点）`,
        stampLabel: boundaryStamped || compareAnchors.length > 0 ? "减噪锚点" : "待落印",
        stamped: boundaryStamped || compareAnchors.length > 0,
      });
      return;
    }
    onPreviewChange({
      headline:
        compareDropSummary.avgDrop !== null
          ? `心慌平均回落 ${compareDropSummary.avgDrop} 分（${compareDropSummary.avgBefore} → ${compareDropSummary.avgAfter}）`
          : `已记下 ${compareDropSummary.totalCount} 次刷群降温断比较`,
      detail: compareDropSummary.summaryText,
      stampLabel: compareDropSummary.completedCount > 0 ? "心慌已退潮" : "沉淀留档",
      stamped: compareDropSummary.completedCount > 0,
    });
  }, [
    tier,
    highTempLocked,
    compareTemp,
    compareNextStep,
    compareTrigger,
    compareSecondsLeft,
    compareSkippedBreath,
    compareSelectedRules,
    noiseFilterPct,
    compareAnchors.length,
    boundaryStamped,
    compareDropSummary,
    onPreviewChange,
  ]);

  function handleSaveComparisonCooldown() {
    const isoNow = nowIsoStamp();
    onAppendPreventionNote({
      id: `cmp-${Date.now()}`,
      kind: "comparison",
      stage: childStage,
      trigger_source: compareTrigger,
      before_temp: compareTemp,
      after_temp: null,
      reality_note: compareReality.trim(),
      next_step: compareNextStep.trim(),
      noise_rules: [...compareSelectedRules],
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onCompleteStep("l1", "compare_cooldown_save");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.65 } });
    }
    setCompareStatusMsg("已记下这次 60 秒降温断比较，稍后可到「沉淀」补记降温后心慌分值。");
  }

  function handleSaveCompareBoundary() {
    const anchor = buildCompareBoundaryAnchor({
      selectedRules: compareSelectedRules,
      customRule: compareCustomRule,
    });
    if (!anchor) {
      setCompareStatusMsg("请至少勾选或写下一条消息环境减噪边界。");
      return;
    }
    onAppendIfThenAnchor(anchor);
    setBoundaryStamped(true);
    onCompleteStep("l2", "compare_filter_seal");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.45 } });
    }
    setCompareCustomRule("");
    setCompareStatusMsg("已落印这条看群减噪锚点，保留学校硬通知、滤淡攀比噪声。");
  }

  function handleLogAfterTemp(id: string, score: number) {
    onUpdatePreventionNote(id, {
      after_temp: score,
      updatedAt: nowIsoStamp(),
    });
    onCompleteStep("l3", "compare_ebb_log");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.4 } });
    }
  }

  // ==================== TIER L1 ====================
  if (tier === "l1") {
    const ringCircumference = 2 * Math.PI * 36;
    const ringOffset = ringCircumference * (1 - exhaleProgress);

    return (
      <div
        className={`cp-stack cp-ws-tier-body s17-w15-ink-host${
          effectiveQuiet ? " s17-w610-quiet-lock" : ""
        }`}
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={effectiveQuiet}
          currentTension={compareTemp}
        />

        <div className="cp-ws-section-flat">
          <span className="cp-label">第一步：刚才是什么触发了心慌比较</span>
          <div className="cp-pills" role="group" aria-label="断比较触发源">
            {COMPARE_TRIGGER_SOURCES.map((src) => (
              <button
                key={src}
                type="button"
                className={`cp-pill${compareTrigger === src ? " is-active" : ""}`}
                aria-pressed={compareTrigger === src}
                onClick={() => setCompareTrigger(src)}
              >
                {src}
              </button>
            ))}
          </div>
        </div>

        <div className="cp-field">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="compare-temp-slider">
              第二步：此刻刷完后的心慌温度（0–10）
            </label>
            <strong className="cp-referee-vol-readout cp-tabular">{compareTemp} / 10</strong>
          </div>
          <input
            id="compare-temp-slider"
            type="range"
            min={0}
            max={10}
            step={1}
            value={compareTemp}
            className="cp-range"
            onChange={(e) => onChangeCompareTemp(Number(e.target.value))}
          />
          <div className="cp-row-between cp-help">
            <span>0 平稳</span>
            <span>5 有点发慌</span>
            <span>8–10 切换纯白 1 分钟着陆暂停</span>
          </div>
        </div>

        {/* P0-03 STRICT >= 8 PURE-WHITE ZERO-PARTICLE GROUNDING LOCK + DK-09 4 HOTLINES */}
        {highTempLocked ? (
          <div
            className="cp-exp-boundary-note s17-w610-crisis-ground"
            role="alert"
            aria-live="assertive"
          >
            <div className="cp-row-between">
              <strong>1 分钟着陆暂停（此刻心慌 {compareTemp} / 10，已静默动效）</strong>
              <span className="cp-help cp-tabular">
                {compareGroundLeft > 0 ? `剩余 ${compareGroundLeft} 秒` : "已完成 1 分钟着陆"}
              </span>
            </div>
            <p className="cp-experiment-boundary-copy">
              先扣下手机，把双脚踩实地面，抬头看看房间里三样柔和颜色的东西，等心慌从高位落一点再往下看。
            </p>
            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-warm cp-btn-sm"
                onClick={() => {
                  if (compareGroundLeft === 0) setCompareGroundLeft(60);
                  setCompareGroundRunning((prev) => !prev);
                }}
              >
                {compareGroundRunning
                  ? "暂停着陆"
                  : compareGroundLeft === 0
                    ? "再着陆 1 分钟"
                    : "开始 1 分钟着陆"}
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                onClick={() => triggerQuickCardModal({ group: "heat" })}
              >
                打开 3 秒急救卡
              </button>
              <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                紧急求助指引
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
        ) : (
          /* Tactile Centerpiece: 水墨滤镜 60 秒扣屏呼气环 */
          <div className="s17-w610-compare-breath">
            <div className="cp-row-between">
              <strong>第三步：水墨滤镜 60 秒扣屏呼气环（吸 4 秒 / 呼 6 秒，随时可跳过）</strong>
              <span className="cp-help cp-tabular">
                {compareSkippedBreath
                  ? "已提前跳过"
                  : compareSecondsLeft === 0
                    ? "已完成 60 秒降温"
                    : `剩余 ${compareSecondsLeft} 秒`}
              </span>
            </div>

            <div className="s17-w610-breath-arena">
              <div className="s17-w610-noise-cloud" aria-hidden="true">
                {FLOATING_NOISE_TAGS.map((tag, idx) => (
                  <span
                    key={tag}
                    className="s17-w610-noise-chip"
                    style={{
                      opacity: isQuietLocked
                        ? 0.45
                        : Math.max(0.12, noiseFadeOpacity - (idx % 2) * 0.08),
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </div>

              <div className="s17-w610-breath-ring-box">
                <svg
                  viewBox="0 0 96 96"
                  className="s17-w610-breath-svg"
                  role="img"
                  aria-label={`扣屏呼气剩余 ${compareSecondsLeft} 秒`}
                >
                  <circle
                    cx="48"
                    cy="48"
                    r="36"
                    fill="var(--cp-surface)"
                    stroke="var(--cp-line)"
                    strokeWidth="4"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r="36"
                    fill="none"
                    stroke="var(--cp-primary)"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference.toFixed(1)}
                    strokeDashoffset={ringOffset.toFixed(1)}
                    transform="rotate(-90 48 48)"
                  />
                  <text x="48" y="45" textAnchor="middle" className="s17-w610-breath-num cp-tabular">
                    {compareSecondsLeft}s
                  </text>
                  <text x="48" y="61" textAnchor="middle" className="s17-w610-breath-phase">
                    {compareSkippedBreath
                      ? "已平稳"
                      : compareTimerRunning
                        ? isInhalePhase
                          ? "吸 4 秒"
                          : "呼 6 秒"
                        : "扣屏歇"}
                  </text>
                </svg>
                <p className="cp-help">
                  把手机反扣到桌面远离指尖，看着周围的比较杂音随呼气一点点退散成柔和纸纹。
                </p>
              </div>
            </div>

            <InkBreathWave
              calmProgress={Math.max(0.22, exhaleProgress)}
              height={42}
              animate={compareTimerRunning}
              label={
                compareTimerRunning
                  ? isInhalePhase
                    ? "轻轻吸气 4 秒"
                    : "慢慢拉长呼气 6 秒"
                  : "比较心慌慢慢平缓"
              }
              quietSafetyMode={effectiveQuiet}
              currentTension={compareTemp}
            />

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => {
                  setCompareSkippedBreath(false);
                  if (compareSecondsLeft === 0) setCompareSecondsLeft(60);
                  setCompareTimerRunning((prev) => !prev);
                }}
              >
                {compareTimerRunning
                  ? "暂停计时"
                  : compareSecondsLeft === 0
                    ? "再来 60 秒"
                    : "开始 60 秒扣屏降温"}
              </button>
              {!compareSkippedBreath ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => {
                    setCompareTimerRunning(false);
                    setCompareSkippedBreath(true);
                  }}
                >
                  已缓过来，提前跳过
                </button>
              ) : null}
            </div>
          </div>
        )}

        {/* Step 4: Reality-Slice Flip Card */}
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="compare-reality-input">
              第四步：现实切片翻卡核对
            </label>
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              aria-pressed={sliceFlipped}
              onClick={() => {
                setSliceFlipped((prev) => !prev);
                if (!isQuietLocked) {
                  particleRef.current?.trigger({ kind: "mist-clear", origin: { x: 0.5, y: 0.5 } });
                }
              }}
            >
              {sliceFlipped ? "翻回群里高光面" : "翻面看见完整日常"}
            </button>
          </div>

          <div
            className={`s17-w610-slice-card${sliceFlipped ? " is-reality" : " is-highlight"}`}
            role="button"
            tabIndex={0}
            aria-pressed={sliceFlipped}
            aria-label="现实切片翻卡：点击翻转对照群里高光与完整日常"
            onClick={() => setSliceFlipped((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setSliceFlipped((prev) => !prev);
              }
            }}
          >
            {!sliceFlipped ? (
              <div className="cp-stack-xs">
                <span className="cp-ws-warm-chip">群聊剪裁出的 30 秒高光</span>
                <strong>别人发出来的那一帧，往往只截取了最顺利、最体面的瞬间</strong>
                <span className="cp-help">轻点卡片翻到背面，回到真实立体的家庭日常</span>
              </div>
            ) : (
              <div className="cp-stack-xs">
                <span className="cp-ws-soft-tag">真实家庭的完整切片</span>
                <p className="cp-quote-serif s17-w610-slice-quote">“{compareReality}”</p>
                <span className="cp-help">不拿别人剪裁好的高光，去审判自家疲惫的傍晚</span>
              </div>
            )}
          </div>

          <div className="cp-pills" role="group" aria-label="现实切片核对句">
            {COMPARE_REALITY_CHECK_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`cp-pill${compareReality === preset ? " is-active" : ""}`}
                onClick={() => {
                  setCompareReality(preset);
                  setSliceFlipped(true);
                }}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            id="compare-reality-input"
            type="text"
            className="cp-input"
            value={compareReality}
            onChange={(e) => setCompareReality(e.target.value)}
          />
        </div>

        {/* Step 5: Tiered Message Quiet Notice (NEVER blindly leaving class groups!) */}
        <div className="cp-ws-section-flat">
          <span className="cp-label">第五步：分层消息降噪（保留学校硬通知，绝不盲目退班群）</span>
          <div className="cp-ws-noise-grid">
            {COMPARE_NOISE_LAYERS.map((layer) => (
              <div
                key={layer.tag}
                className={`cp-ws-noise-col ${
                  layer.tone === "celadon" ? "is-celadon" : "is-warm"
                }`}
              >
                <span className="cp-ws-soft-tag">{layer.tag}</span>
                <strong>{layer.title}</strong>
                <p className="cp-help">{layer.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Step 6: Return to Own Tonight Step */}
        <div className="cp-ws-section-flat">
          <label className="cp-label" htmlFor="compare-next-input">
            第六步：退回自家今晚这一小步
          </label>
          <div className="cp-pills" role="group" aria-label="退回自家今晚一小步">
            {COMPARE_NEXT_STEP_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`cp-pill${compareNextStep === preset ? " is-active" : ""}`}
                onClick={() => setCompareNextStep(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            id="compare-next-input"
            type="text"
            className="cp-input"
            value={compareNextStep}
            onChange={(e) => setCompareNextStep(e.target.value)}
          />
          <div className="cp-row cp-row-tight">
            <button
              type="button"
              className="cp-btn cp-btn-secondary"
              onClick={handleSaveComparisonCooldown}
            >
              记下这次 60 秒降温断比较
            </button>
          </div>
          {compareStatusMsg ? (
            <p className="cp-ws-inline-notice" role="status">
              {compareStatusMsg}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  // ==================== TIER L2: 社媒噪声滤网滑杆 ====================
  if (tier === "l2") {
    const noiseOpacity = Number(Math.max(0.14, 1 - (noiseFilterPct / 100) * 0.86).toFixed(2));
    return (
      <div
        className={`cp-stack cp-ws-tier-body s17-w15-ink-host${
          effectiveQuiet ? " s17-w610-quiet-lock" : ""
        }`}
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={effectiveQuiet}
          currentTension={compareTemp}
        />

        {highTempLocked ? (
          <div className="cp-exp-boundary-note s17-w610-crisis-ground" role="alert">
            <strong>此刻心慌温度 {compareTemp} / 10，先回到「入门」做 1 分钟着陆暂停</strong>
            <div className="cp-ws-hotline-strip" aria-label="官方求助热线">
              {DK09_OFFICIAL_HOTLINES.map((h) => (
                <a key={h.number} href={`tel:${h.number}`} className="cp-ws-hotline-chip">
                  <strong>{h.number}</strong>
                  <span>{h.name}</span>
                </a>
              ))}
            </div>
          </div>
        ) : null}

        {/* Tactile Centerpiece: 社媒噪声滤网滑杆 */}
        <div className="s17-w610-filter-stage">
          <div className="cp-row-between">
            <div>
              <span className="cp-label">社媒噪声滤网滑杆</span>
              <p className="cp-help">拖动滤网强度，体会「只留学校硬通知、滤淡晒娃攀比帖」的清爽感</p>
            </div>
            <InkStampSeal
              label={noiseFilterPct >= 60 ? "硬通知清晰" : "噪声偏高"}
              sublabel={`过滤 ${noiseFilterPct}%`}
              stamped={boundaryStamped || noiseFilterPct >= 60}
              tone="celadon"
              size="sm"
              quietSafetyMode={effectiveQuiet}
              currentTension={compareTemp}
            />
          </div>

          <div className="s17-w610-slider-wrap">
            <div className="cp-row-between s17-w610-slider-ends">
              <span className="cp-help">0% 全部消息同时涌入</span>
              <strong className="cp-tabular s17-w610-filter-readout">滤网 {noiseFilterPct}%</strong>
              <span className="cp-help">100% 只留学校硬通知</span>
            </div>
            <input
              id="compare-noise-filter"
              type="range"
              min={0}
              max={100}
              step={5}
              value={noiseFilterPct}
              className="cp-range"
              aria-label="社媒噪声滤网强度滑杆"
              onChange={(e) => setNoiseFilterPct(Number(e.target.value))}
            />
          </div>

          <div className="s17-w610-feed-preview" aria-live="polite">
            {GROUP_FEED_SAMPLES.map((msg) => {
              const isNoise = msg.kind === "noise";
              return (
                <div
                  key={msg.id}
                  className={`s17-w610-feed-item${isNoise ? " is-noise" : " is-notice"}${
                    isNoise && noiseFilterPct >= 75 ? " is-filtered" : ""
                  }`}
                  style={isNoise ? { opacity: noiseOpacity } : undefined}
                >
                  <div className="cp-row-between">
                    <span className={isNoise ? "cp-ws-warm-chip" : "cp-ws-soft-tag"}>
                      {msg.badge}
                    </span>
                    <span className="cp-help">
                      {isNoise
                        ? noiseFilterPct >= 75
                          ? "已滤淡退散"
                          : "正在降噪"
                        : "始终清晰保留"}
                    </span>
                  </div>
                  <p className="s17-w610-feed-text">{msg.text}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Preserved Boundary Selection & Anchor Stamping */}
        <div className="cp-ws-section-flat">
          <span className="cp-label">消息环境减噪边界清单（可多选，写入情境锚点）</span>
          <p className="cp-help">
            把需要盯着的学校硬通知留下来，只给容易诱发攀比心慌的刷屏时间设一道温和边界。
          </p>
          <div className="cp-pills" role="group" aria-label="消息环境减噪边界预设">
            {COMPARE_BOUNDARY_PRESETS.map((rule) => {
              const active = compareSelectedRules.includes(rule);
              return (
                <button
                  key={rule}
                  type="button"
                  className={`cp-pill${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    setCompareSelectedRules((prev) =>
                      prev.includes(rule) ? prev.filter((x) => x !== rule) : [...prev, rule],
                    );
                    setBoundaryStamped(false);
                  }}
                >
                  {rule}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            className="cp-input"
            value={compareCustomRule}
            onChange={(e) => {
              setCompareCustomRule(e.target.value);
              setBoundaryStamped(false);
            }}
            placeholder="也可以补充一条你家的看群或刷帖边界"
            aria-label="自定义看群减噪边界"
          />
          <div className="cp-row cp-row-tight">
            <button
              type="button"
              className="cp-btn cp-btn-secondary"
              onClick={handleSaveCompareBoundary}
            >
              落印存为我的看群减噪锚点
            </button>
          </div>
          {compareStatusMsg ? (
            <p className="cp-ws-inline-notice" role="status">
              {compareStatusMsg}
            </p>
          ) : null}
        </div>

        {compareAnchors.length > 0 ? (
          <div className="cp-ws-section-flat">
            <span className="cp-label">已保存的消息减噪边界（{compareAnchors.length} 条）</span>
            <div className="cp-ws-flat-list">
              {compareAnchors.slice(0, 5).map((anc) => (
                <div key={anc.id} className="cp-ws-flat-row">
                  <strong>{anc.action}</strong>
                  {anc.plan_b ? <p className="cp-help">备选：{anc.plan_b}</p> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== TIER L3: 心慌退潮水位对比柱 + 原地补记 ====================
  return (
    <div
      className={`cp-stack cp-ws-tier-body s17-w15-ink-host${
        effectiveQuiet ? " s17-w610-quiet-lock" : ""
      }`}
      data-quiet-safety={isQuietLocked ? "true" : undefined}
    >
      <InkParticleCanvas
        ref={particleRef}
        quietSafetyMode={effectiveQuiet}
        currentTension={compareTemp}
      />

      <div className="cp-ws-metric-strip">
        <div className="cp-ws-metric-cell">
          <span className="cp-help">已记录断比较</span>
          <strong className="cp-tabular">{compareDropSummary.totalCount} 次</strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">平均降温前 / 后</span>
          <strong className="cp-tabular">
            {compareDropSummary.avgBefore !== null && compareDropSummary.avgAfter !== null
              ? `${compareDropSummary.avgBefore} → ${compareDropSummary.avgAfter}`
              : "待补记"}
          </strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">平均心慌回落</span>
          <strong className="cp-tabular">
            {compareDropSummary.avgDrop !== null ? `${compareDropSummary.avgDrop} 分` : "待补记"}
          </strong>
        </div>
      </div>

      <p className="cp-ws-lead-summary">{compareDropSummary.summaryText}</p>

      {/* Visual Centerpiece: 心慌退潮水位对比柱 */}
      {compareDropSummary.items.length > 0 ? (
        <div className="s17-w610-ebb-chart">
          <div className="cp-row-between">
            <span className="cp-label">心慌退潮水位对比柱</span>
            <span className="cp-help">暖赭柱为刚刷完时，青瓷柱为扣屏退潮后</span>
          </div>
          <div className="s17-w610-ebb-rows">
            {compareDropSummary.items.slice(0, 6).map((item) => {
              const beforePct = Math.max(8, item.beforeTemp * 10);
              const afterPct =
                item.afterTemp !== null ? Math.max(6, item.afterTemp * 10) : null;
              return (
                <div key={`ebb-${item.id}`} className="s17-w610-ebb-row">
                  <div className="cp-row-between">
                    <span className="s17-w610-ebb-title">{item.triggerSource}</span>
                    <span className="cp-help cp-tabular">{item.dropLabel}</span>
                  </div>
                  <div className="s17-w610-ebb-bar-group">
                    <div className="s17-w610-ebb-bars" aria-hidden="true">
                      <div className="s17-w610-ebb-track">
                        <div
                          className="s17-w610-ebb-fill is-before"
                          style={{ width: `${beforePct}%` }}
                        />
                      </div>
                      <div
                        className={`s17-w610-ebb-track${afterPct === null ? " is-pending" : ""}`}
                      >
                        {afterPct !== null ? (
                          <div
                            className="s17-w610-ebb-fill is-after"
                            style={{ width: `${afterPct}%` }}
                          />
                        ) : null}
                      </div>
                    </div>
                    {afterPct === null ? (
                      <p className="s17-w610-ebb-pending">下方滑杆补记退潮水位</p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {compareDropSummary.items.length === 0 ? (
        <div className="cp-row">
          <button
            type="button"
            className="cp-btn cp-btn-secondary cp-btn-sm"
            onClick={() => onSwitchTier("l1")}
          >
            回「入门」记下第一次 60 秒降温断比较
          </button>
        </div>
      ) : (
        <div className="cp-ws-flat-list">
          {compareDropSummary.items.map((item) => {
            const sliderValue = item.afterTemp ?? Math.max(0, item.beforeTemp - 2);
            return (
              <div key={item.id} className="cp-ws-flat-row">
                <div className="cp-row-between">
                  <strong>
                    {item.triggerSource}（{item.savedAt}）
                  </strong>
                  <span className="cp-ws-delta-tag cp-tabular">{item.dropLabel}</span>
                </div>
                {item.nextStep ? <p className="cp-help">当时一小步：{item.nextStep}</p> : null}

                {/* In-place post-score slider */}
                <div className="s17-w610-inline-post">
                  <div className="cp-row-between">
                    <label className="cp-help" htmlFor={`cmp-after-slider-${item.id}`}>
                      拖动补记降温后心慌水位（0–10）
                    </label>
                    <strong className="cp-tabular s17-w610-filter-readout">
                      {item.afterTemp !== null ? `${item.afterTemp} / 10` : `滑至 ${sliderValue} 分`}
                    </strong>
                  </div>
                  <input
                    id={`cmp-after-slider-${item.id}`}
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={sliderValue}
                    className="cp-range"
                    onChange={(e) => handleLogAfterTemp(item.id, Number(e.target.value))}
                  />
                </div>

                {/* Preserved 0-10 Direct Tap Score Buttons */}
                <div className="cp-ws-score-row" role="group" aria-label="快捷补记降温后心慌分值">
                  <span className="cp-help">快捷点选：</span>
                  {SCORE_SCALE_0_TO_10.map((score) => {
                    const active = item.afterTemp === score;
                    return (
                      <button
                        key={score}
                        type="button"
                        className={`cp-ws-score-btn cp-tabular${active ? " is-active" : ""}`}
                        aria-pressed={active}
                        onClick={() => handleLogAfterTemp(item.id, score)}
                      >
                        {score}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
