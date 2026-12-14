// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 工坊 7（睡前 90 秒合上今天）全三阶触感互动模块（E-142 / E-112 / E-114）：
// 全程严格保持温润宣纸暖亮底色（严禁任何深色夜景模式）；
// 入门：实体宣纸木抽屉收纳滑入 + 做稳印章 + 可选 30 秒慢呼气柔波；
// 深化：次日晨间抽屉三向轻滑分拣卡（InkSwipeCardDeck）；
// 沉淀：晚安稳住手账簿（完整保留 bedtime_closures 做稳摘录墙与次日回看印记）。

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  InkBreathWave,
  InkParticleCanvas,
  InkStampSeal,
  InkSwipeCardDeck,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
  type InkSwipeCardItem,
  type InkSwipeDirection,
} from "../InkWashFx";
import { nowIsoStamp, type BedtimeClosureRecord } from "../perfectionismCloudSync";
import {
  BEDTIME_DRAWER_TIMES,
  BEDTIME_STEADY_PRESETS,
  BEDTIME_WORRY_PRESETS,
  buildBedtimeClosureSlip,
  buildMorningDrawerReviewList,
  buildSteadyThingsWall,
  MORNING_REVIEW_STATUSES,
  type ChildStageId,
  type MorningReviewStatusKey,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface BedtimeTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface BedtimeTierToysProps {
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  quietSafetyMode: boolean;
  currentTension: number;
  bedtimeClosures: BedtimeClosureRecord[];
  onAppendBedtimeClosure: (record: BedtimeClosureRecord) => void;
  onUpdateBedtimeClosure: (id: string, patch: Partial<BedtimeClosureRecord>) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: WorkshopTierKey, stampCode?: string) => void;
  onPreviewChange?: (preview: BedtimeTierPreviewPayload) => void;
}

interface MorningSortCard extends InkSwipeCardItem {
  worryText: string;
  steadyThing: string;
  drawerTime: string;
  savedAt: string;
  morningStatus: string;
}

const SWIPE_TO_STATUS: Record<InkSwipeDirection, { key: MorningReviewStatusKey; toast: string }> = {
  right: { key: "handled", toast: "已标为「已顺手处理」，心头腾出一点空。" },
  up: { key: "not_serious", toast: "已标为「白天看没那么重」，昨晚的紧绷退散了。" },
  left: { key: "deferred", toast: "已标为「再往后缓一步」，不急着今天清零。" },
};

const STATUS_SEAL_LABEL: Record<string, string> = {
  handled: "已顺手处理",
  not_serious: "白天没那么重",
  deferred: "缓一步再看",
};

export function BedtimeTierToys({
  tier,
  childStage,
  quietSafetyMode,
  currentTension,
  bedtimeClosures,
  onAppendBedtimeClosure,
  onUpdateBedtimeClosure,
  onCopyText,
  copiedKey,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: BedtimeTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  // L1 state
  const [bedWorry, setBedWorry] = useState<string>(BEDTIME_WORRY_PRESETS[0]);
  const [bedSteady, setBedSteady] = useState<string>(BEDTIME_STEADY_PRESETS[0]);
  const [bedDrawerPut, setBedDrawerPut] = useState<boolean>(false);
  const [bedDrawerTime, setBedDrawerTime] = useState<string>(BEDTIME_DRAWER_TIMES[0]);
  const [bedBreathRunning, setBedBreathRunning] = useState<boolean>(false);
  const [bedBreathLeft, setBedBreathLeft] = useState<number>(30);
  const [bedStatusMsg, setBedStatusMsg] = useState<string>("");
  const bedTimerRef = useRef<number | null>(null);

  // L2 state
  const [showReviewedInDeck, setShowReviewedInDeck] = useState<boolean>(false);
  const [sortedThisSessionIds, setSortedThisSessionIds] = useState<string[]>([]);
  const [morningNotice, setMorningNotice] = useState<string>("");

  useEffect(() => {
    if (!bedBreathRunning || quietSafetyMode) {
      if (bedTimerRef.current !== null) {
        window.clearInterval(bedTimerRef.current);
        bedTimerRef.current = null;
      }
      if (quietSafetyMode && bedBreathRunning) setBedBreathRunning(false);
      return;
    }
    bedTimerRef.current = window.setInterval(() => {
      setBedBreathLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => {
      if (bedTimerRef.current !== null) {
        window.clearInterval(bedTimerRef.current);
        bedTimerRef.current = null;
      }
    };
  }, [bedBreathRunning, quietSafetyMode]);

  useEffect(() => {
    if (bedBreathRunning && bedBreathLeft === 0) {
      setBedBreathRunning(false);
      if (!isQuietLocked) {
        particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.68 } });
      }
    }
  }, [bedBreathRunning, bedBreathLeft, isQuietLocked]);

  const bedtimeSlip = useMemo(
    () =>
      buildBedtimeClosureSlip({
        worryText: bedWorry,
        steadyThing: bedSteady,
        drawerPut: bedDrawerPut,
      }),
    [bedWorry, bedSteady, bedDrawerPut],
  );

  const morningReview = useMemo(
    () => buildMorningDrawerReviewList(bedtimeClosures),
    [bedtimeClosures],
  );
  const steadyWall = useMemo(() => buildSteadyThingsWall(bedtimeClosures), [bedtimeClosures]);

  const closureStatusById = useMemo(() => {
    const map = new Map<string, { status: string; worry: string; drawerTime: string }>();
    for (const item of bedtimeClosures) {
      if (item && item.id) {
        map.set(item.id, {
          status: String(item.morning_status || "").trim(),
          worry: String(item.worry_text || "").trim(),
          drawerTime: String(item.drawer_time || "").trim(),
        });
      }
    }
    return map;
  }, [bedtimeClosures]);

  const morningDeckCards = useMemo<MorningSortCard[]>(() => {
    const pool = showReviewedInDeck
      ? morningReview.items.filter((item) => !sortedThisSessionIds.includes(item.id))
      : morningReview.items.filter((item) => !item.morningStatus);
    return pool.map((item) => ({
      id: item.id,
      title: item.worryText,
      worryText: item.worryText,
      steadyThing: item.steadyThing,
      drawerTime: item.drawerTime,
      savedAt: item.savedAt,
      morningStatus: item.morningStatus,
    }));
  }, [morningReview.items, showReviewedInDeck, sortedThisSessionIds]);

  const breathElapsed = 30 - bedBreathLeft;
  const breathProgress = Math.min(1, Math.max(0, breathElapsed / 30));
  const breathCycleSec = breathElapsed % 10;
  const isInhalePhase = bedBreathRunning && breathCycleSec < 4;

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l1") {
      onPreviewChange({
        headline: bedSteady.trim()
          ? `今天做稳：${bedSteady.trim()}`
          : "今晚先把打转小事收入明早抽屉",
        detail: bedDrawerPut
          ? `已收进${bedDrawerTime}抽屉，今晚不审案`
          : "点一下宣纸抽屉把打转小事暂存到明早",
        stampLabel: bedDrawerPut ? "已收抽屉" : "准备收尾",
        stamped: bedDrawerPut,
      });
      return;
    }
    if (tier === "l2") {
      onPreviewChange({
        headline:
          morningReview.totalCount > 0
            ? `晨间抽屉已轻回看 ${morningReview.reviewedCount} / ${morningReview.totalCount} 件`
            : "次日晨间抽屉三向分拣",
        detail:
          morningReview.notSeriousCount > 0
            ? `其中 ${morningReview.notSeriousCount} 件白天发现没那么重`
            : "向右顺手处理，向上没那么重，向左再缓一步",
        stampLabel: morningReview.reviewedCount > 0 ? "晨间已分拣" : "待回看",
        stamped: morningReview.reviewedCount > 0,
      });
      return;
    }
    onPreviewChange({
      headline:
        steadyWall.length > 0
          ? `晚安稳住手账簿已留存 ${steadyWall.length} 件做稳小事`
          : "晚安稳住手账簿",
      detail: steadyWall[0] ? `最近一句：“${steadyWall[0].text}”` : "全程温润宣纸，不计连胜",
      stampLabel: steadyWall.length > 0 ? "安心收尾" : "沉淀留档",
      stamped: steadyWall.length > 0,
    });
  }, [
    tier,
    bedSteady,
    bedDrawerPut,
    bedDrawerTime,
    morningReview.totalCount,
    morningReview.reviewedCount,
    morningReview.notSeriousCount,
    steadyWall,
    onPreviewChange,
  ]);

  function handleToggleDrawerTuck() {
    setBedDrawerPut((prev) => {
      const next = !prev;
      if (next && !isQuietLocked) {
        particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.28 } });
      }
      return next;
    });
  }

  function handleSaveBedtimeClosure() {
    if (!bedWorry.trim() && !bedSteady.trim()) {
      setBedStatusMsg("写一句今晚打转的小事或今天做稳的小事即可合上今天。");
      return;
    }
    const isoNow = nowIsoStamp();
    const putIntoDrawer = bedDrawerPut || Boolean(bedWorry.trim());
    if (!bedDrawerPut && bedWorry.trim()) {
      setBedDrawerPut(true);
    }
    onAppendBedtimeClosure({
      id: `bed-${Date.now()}`,
      stage: childStage,
      worry_text: bedWorry.trim(),
      steady_thing: bedSteady.trim(),
      drawer_put: putIntoDrawer,
      drawer_time: bedDrawerTime,
      morning_status: "",
      closing_line: bedtimeSlip.closingLine,
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onCompleteStep("l1", "bedtime_drawer_tuck");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.45 } });
    }
    setBedStatusMsg("已收入明早抽屉并合上今天，明早可到「深化」轻划三向分拣。");
  }

  function handleMorningSwipe(card: MorningSortCard, dir: InkSwipeDirection) {
    const mapped = SWIPE_TO_STATUS[dir];
    if (!mapped) return;
    onUpdateBedtimeClosure(card.id, {
      morning_status: mapped.key,
      updatedAt: nowIsoStamp(),
    });
    setSortedThisSessionIds((prev) => (prev.includes(card.id) ? prev : [...prev, card.id]));
    onCompleteStep("l2", "bedtime_morning_sort");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "mist-clear", origin: { x: 0.5, y: 0.42 } });
    }
    setMorningNotice(mapped.toast);
  }

  // ==================== TIER L1: 实体宣纸木抽屉 + 做稳印章 + 30s 柔波 ====================
  if (tier === "l1") {
    const ringCircumference = 2 * Math.PI * 24;
    const ringOffset = ringCircumference * (1 - breathProgress);

    return (
      <div
        className="cp-stack cp-ws-tier-body s17-w15-ink-host s17-w610-bedtime-paper"
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        {/* Tactile Centerpiece: 实体宣纸木抽屉（纯宣纸暖亮，严禁深色夜景） */}
        <div className="s17-w610-wood-drawer-stage">
          <div className="cp-row-between">
            <span className="cp-label">第一步：把今晚打转的一件小事收入明早宣纸抽屉</span>
            <InkStampSeal
              label={bedDrawerPut ? "已收抽屉" : "待收纳"}
              sublabel={bedDrawerTime}
              stamped={bedDrawerPut}
              tone="vermilion"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>

          <div className="cp-pills" role="group" aria-label="今晚打转小事参考">
            {BEDTIME_WORRY_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`cp-pill${bedWorry === preset ? " is-active" : ""}`}
                onClick={() => {
                  setBedWorry(preset);
                  setBedDrawerPut(false);
                }}
              >
                {preset}
              </button>
            ))}
          </div>

          <input
            id="bed-worry-input"
            type="text"
            className="cp-input"
            value={bedWorry}
            onChange={(e) => {
              setBedWorry(e.target.value);
              setBedDrawerPut(false);
            }}
            placeholder="写一件今晚想先放下的小插曲"
            aria-label="今晚打转的小事"
          />

          {/* Physical Rice-Paper Wood Drawer Visual */}
          <div className={`s17-w610-wood-drawer${bedDrawerPut ? " is-tucked" : ""}`}>
            <div className="s17-w610-drawer-slot">
              <div className="s17-w610-worry-slip" aria-live="polite">
                <span className="s17-w610-kicker">今晚小事笺</span>
                <p className="cp-quote-serif s17-w610-slip-text">
                  {bedWorry.trim() || "今晚先不审案，把念头轻轻放好"}
                </p>
              </div>
            </div>

            <div className="s17-w610-drawer-front">
              <div className="s17-w610-drawer-grain" aria-hidden="true" />
              <span className="s17-w610-drawer-plate">明早抽屉（{bedDrawerTime}）</span>
              <span className="s17-w610-drawer-handle" aria-hidden="true" />
              <span className="cp-help">
                {bedDrawerPut
                  ? "小事笺已稳稳滑入抽屉，明早白天再看"
                  : "点右侧按钮把纸笺滑进抽屉，今晚不再反复盘问"}
              </span>
            </div>
          </div>

          <div className="cp-row-between">
            <div className="cp-pills" role="group" aria-label="明早回看抽屉时段">
              {BEDTIME_DRAWER_TIMES.map((timeLabel) => (
                <button
                  key={timeLabel}
                  type="button"
                  className={`cp-pill${bedDrawerTime === timeLabel ? " is-active" : ""}`}
                  onClick={() => setBedDrawerTime(timeLabel)}
                >
                  {timeLabel}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`cp-btn cp-btn-sm ${bedDrawerPut ? "cp-btn-tonal" : "cp-btn-secondary"}`}
              aria-pressed={bedDrawerPut}
              onClick={handleToggleDrawerTuck}
            >
              {bedDrawerPut ? "已收入明早抽屉（可抽出修改）" : "收入明早抽屉"}
            </button>
          </div>
        </div>

        {/* Step 2: Steady Thing Stamp */}
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="bed-steady-input">
              第二步：留住今天做稳的一件普通小事（不被一次失误一票否决）
            </label>
            <InkStampSeal
              label="做稳一件"
              stamped={Boolean(bedSteady.trim())}
              tone="celadon"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>
          <div className="cp-pills" role="group" aria-label="今天做稳的小事参考">
            {BEDTIME_STEADY_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`cp-pill${bedSteady === preset ? " is-active" : ""}`}
                onClick={() => setBedSteady(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            id="bed-steady-input"
            type="text"
            className="cp-input"
            value={bedSteady}
            onChange={(e) => setBedSteady(e.target.value)}
            placeholder="例如：很累还是陪孩子洗漱完了"
          />
        </div>

        {/* Optional 30s Calm Exhale Ring + InkBreathWave (100% Warm Rice Paper) */}
        <div className="cp-ws-bedtime-exhale s17-w610-bedtime-exhale">
          <div className="s17-w610-bedtime-exhale-head">
            <div className="s17-w610-exhale-ring-wrap" aria-hidden="true">
              <svg viewBox="0 0 60 60" className="s17-w610-exhale-ring-svg">
                <circle
                  cx="30"
                  cy="30"
                  r="24"
                  fill="none"
                  stroke="var(--cp-line)"
                  strokeWidth="3.5"
                />
                <circle
                  cx="30"
                  cy="30"
                  r="24"
                  fill="none"
                  stroke="var(--cp-primary)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference.toFixed(1)}
                  strokeDashoffset={ringOffset.toFixed(1)}
                  transform="rotate(-90 30 30)"
                />
                <text x="30" y="34" textAnchor="middle" className="s17-w610-exhale-sec cp-tabular">
                  {bedBreathLeft}s
                </text>
              </svg>
            </div>
            <div className="cp-stack-xs s17-w610-exhale-copy">
              <strong>可选：睡前 30 秒慢呼气（吸 4 秒 / 呼 6 秒）</strong>
              <p className="cp-help">
                {bedBreathRunning
                  ? isInhalePhase
                    ? "轻轻吸气 4 秒，让腹部慢慢松开"
                    : "慢慢拉长呼气 6 秒，把肩膀和牙关都放下来"
                  : bedBreathLeft === 0
                    ? "已完成 30 秒慢呼气，可以直接合上今天去休息。"
                    : "如果眼皮已经发沉，也可以直接跳过呼吸，保存手账去睡。"}
              </p>
            </div>
          </div>

          <InkBreathWave
            calmProgress={bedBreathRunning ? Math.max(0.28, breathProgress) : 0.72}
            height={44}
            animate={bedBreathRunning}
            label={
              bedBreathRunning
                ? isInhalePhase
                  ? "轻吸气"
                  : "慢呼气"
                : "温润宣纸柔波"
            }
            quietSafetyMode={quietSafetyMode}
            currentTension={currentTension}
          />

          <div className="cp-row cp-row-tight">
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              disabled={quietSafetyMode}
              onClick={() => {
                if (bedBreathLeft === 0) setBedBreathLeft(30);
                setBedBreathRunning((prev) => !prev);
              }}
            >
              {bedBreathRunning
                ? "暂停慢呼气"
                : bedBreathLeft === 0
                  ? "再来 30 秒"
                  : "开始 30 秒慢呼气"}
            </button>
            {bedBreathLeft < 30 ? (
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => {
                  setBedBreathRunning(false);
                  setBedBreathLeft(30);
                }}
              >
                重置
              </button>
            ) : null}
          </div>
        </div>

        <div className="cp-ws-quote-preview">
          <span className="cp-help">睡前收尾手账</span>
          <p className="cp-quote-serif">{bedtimeSlip.closingLine}</p>
        </div>

        <div className="cp-row cp-row-tight">
          <button
            type="button"
            className="cp-btn cp-btn-secondary"
            onClick={handleSaveBedtimeClosure}
          >
            合上今天，存入睡前手账
          </button>
        </div>
        {bedStatusMsg ? (
          <p className="cp-ws-inline-notice" role="status">
            {bedStatusMsg}
          </p>
        ) : null}
      </div>
    );
  }

  // ==================== TIER L2: 次日晨间抽屉 三向轻滑分拣卡 ====================
  if (tier === "l2") {
    return (
      <div
        className="cp-stack cp-ws-tier-body s17-w15-ink-host s17-w610-bedtime-paper"
        data-quiet-safety={isQuietLocked ? "true" : undefined}
      >
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        <div className="cp-ws-metric-strip">
          <div className="cp-ws-metric-cell">
            <span className="cp-help">明早抽屉共</span>
            <strong className="cp-tabular">{morningReview.totalCount} 件</strong>
          </div>
          <div className="cp-ws-metric-cell">
            <span className="cp-help">已次日回看</span>
            <strong className="cp-tabular">{morningReview.reviewedCount} 件</strong>
          </div>
          <div className="cp-ws-metric-cell">
            <span className="cp-help">白天发现没那么重</span>
            <strong className="cp-tabular">{morningReview.notSeriousCount} 件</strong>
          </div>
        </div>

        {morningReview.items.length === 0 ? (
          <div className="cp-stack-sm">
            <p className="cp-help">
              先在「入门」把今晚打转的小事滑进明早抽屉，次日白天回来这里轻划三向分拣。
            </p>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => onSwitchTier("l1")}
              >
                回到「入门」放进明早抽屉
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="cp-ws-section-flat">
              <div className="cp-row-between">
                <span className="cp-label">次日晨间抽屉三向轻滑分拣台</span>
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => {
                    setShowReviewedInDeck((prev) => !prev);
                    setSortedThisSessionIds([]);
                  }}
                >
                  {showReviewedInDeck ? "只看待分拣纸笺" : "重看全部抽屉纸笺"}
                </button>
              </div>

              <InkSwipeCardDeck
                items={morningDeckCards}
                onSwipe={handleMorningSwipe}
                ariaLabel="次日晨间抽屉三向分拣卡叠"
                quietSafetyMode={quietSafetyMode}
                currentTension={currentTension}
                actions={{
                  left: { label: "再往后缓一步", hint: "向左轻划", tone: "neutral" },
                  up: { label: "白天看没那么重", hint: "向上轻划", tone: "warm" },
                  right: { label: "已顺手处理", hint: "向右轻划", tone: "celadon" },
                }}
                emptyState={
                  <div className="s17-w15-deck-done">
                    <InkStampSeal
                      label="抽屉已理净"
                      tone="celadon"
                      size="sm"
                      quietSafetyMode={quietSafetyMode}
                      currentTension={currentTension}
                    />
                    <p className="cp-help">待分拣的明早小事笺都已经安放好了。</p>
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => {
                        setShowReviewedInDeck(true);
                        setSortedThisSessionIds([]);
                      }}
                    >
                      翻出已回看纸笺再整理
                    </button>
                  </div>
                }
                renderCard={(card) => (
                  <div className="s17-w610-morning-card">
                    <div className="cp-row-between">
                      <span className="cp-ws-soft-tag">{card.drawerTime}</span>
                      <span className="cp-help cp-tabular">{card.savedAt}</span>
                    </div>
                    <p className="cp-quote-serif s17-w610-morning-worry">“{card.worryText}”</p>
                    {card.steadyThing ? (
                      <p className="cp-help">那晚同时做稳的事：{card.steadyThing}</p>
                    ) : null}
                  </div>
                )}
              />

              {morningNotice ? (
                <p className="cp-ws-inline-notice" role="status" aria-live="polite">
                  {morningNotice}
                </p>
              ) : null}
            </div>

            {/* Preserved Direct 3-State List for Quick Adjustment */}
            <div className="cp-ws-section-flat">
              <span className="cp-label">抽屉清单（也可直接点按调整状态）</span>
              <div className="cp-ws-flat-list">
                {morningReview.items.map((item) => (
                  <div key={item.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <strong>{item.worryText}</strong>
                      <span className="cp-help cp-tabular">
                        {item.drawerTime}（{item.savedAt}）
                      </span>
                    </div>
                    <div className="cp-pills" role="group" aria-label="次日晨间抽屉三态回看">
                      {MORNING_REVIEW_STATUSES.map((st) => {
                        const active = item.morningStatus === st.key;
                        return (
                          <button
                            key={st.key}
                            type="button"
                            className={`cp-pill${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() => {
                              onUpdateBedtimeClosure(item.id, {
                                morning_status: st.key,
                                updatedAt: nowIsoStamp(),
                              });
                              onCompleteStep("l2", "bedtime_morning_sort");
                              if (!isQuietLocked) {
                                particleRef.current?.trigger({
                                  kind: "mist-clear",
                                  origin: { x: 0.5, y: 0.6 },
                                });
                              }
                            }}
                          >
                            {st.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // ==================== TIER L3: 晚安稳住手账簿 ====================
  return (
    <div
      className="cp-stack cp-ws-tier-body s17-w15-ink-host s17-w610-bedtime-paper"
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
            <span className="cp-label">晚安稳住手账簿（今天做稳的小事摘录墙）</span>
            <p className="cp-help">
              这些平平常常的小事正是撑起孩子安稳日常的底座，累的时候翻两页温润纸笺看看。
            </p>
          </div>
          <InkStampSeal
            label={`摘录 ${steadyWall.length} 页`}
            stamped={steadyWall.length > 0}
            tone="celadon"
            size="sm"
            quietSafetyMode={quietSafetyMode}
            currentTension={currentTension}
          />
        </div>

        {steadyWall.length === 0 ? (
          <div className="cp-row">
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => onSwitchTier("l1")}
            >
              去「入门」记下今天做稳的第一件小事
            </button>
          </div>
        ) : (
          <div className="s17-w610-bedtime-book">
            {steadyWall.map((item) => {
              const copyId = `steady-${item.id}`;
              const matched = closureStatusById.get(item.id);
              const morningSeal = matched?.status ? STATUS_SEAL_LABEL[matched.status] || "" : "";
              return (
                <article key={item.id} className="s17-w610-bedtime-folio">
                  <div className="cp-row-between">
                    <span className="cp-help cp-tabular">{item.savedAt}</span>
                    <div className="cp-topic-tonight-actions">
                      {morningSeal ? (
                        <InkStampSeal
                          label={morningSeal}
                          tone={matched?.status === "not_serious" ? "vermilion" : "celadon"}
                          size="sm"
                          quietSafetyMode={quietSafetyMode}
                          currentTension={currentTension}
                        />
                      ) : null}
                      <button
                        type="button"
                        className="cp-topic-inline-action"
                        onClick={() => {
                          onCopyText(copyId, item.text);
                          onCompleteStep("l3", "bedtime_steady_copy");
                          if (!isQuietLocked) {
                            particleRef.current?.trigger({
                              kind: "celadon-spark",
                              origin: { x: 0.6, y: 0.4 },
                            });
                          }
                        }}
                      >
                        {copiedKey === copyId ? "已复制" : "复制"}
                      </button>
                    </div>
                  </div>
                  <p className="cp-quote-serif s17-w610-folio-quote">“{item.text}”</p>
                  {matched?.worry ? (
                    <p className="cp-help s17-w610-folio-sub">
                      当晚暂存抽屉：{matched.worry}
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
