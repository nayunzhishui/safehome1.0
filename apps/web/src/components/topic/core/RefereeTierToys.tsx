// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 工坊 2（内在裁判调音台）深化与沉淀触感互动模块：
// 深化：三层水墨拨雾与声波缓和台；沉淀：苛责词云淡墨退散画布 + 降噪弧表 + 完整保留既有统计与记录。

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  InkBreathWave,
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import { nowIsoStamp, type RefereeRewriteRecord } from "../perfectionismCloudSync";
import {
  CFT_DECISION_PRESETS,
  CFT_THANK_PRESETS,
  CFT_WORRY_PRESETS,
  buildCftProtectiveResponse,
  formatDisplayTimestamp,
  summarizeRecurringCriticThemes,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface RefereeTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface RefereeTierToysProps {
  tier: Exclude<WorkshopTierKey, "l1">;
  quietSafetyMode: boolean;
  currentTension: number;
  refereeQuote: string;
  onChangeRefereeQuote: (value: string) => void;
  refereeVolume: number;
  onChangeRefereeReply: (value: string) => void;
  refereeRewrites: RefereeRewriteRecord[];
  onAppendRefereeRewrite: (record: RefereeRewriteRecord) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: Exclude<WorkshopTierKey, "l1">, stampCode?: string) => void;
  onPreviewChange?: (preview: RefereeTierPreviewPayload) => void;
}

interface CloudWordItem {
  id: string;
  word: string;
  themeLabel: string;
  count: number;
  inkOpacity: number;
  counterReply: string;
  sampleQuote: string;
  avgVol: number;
}

const CLOUD_SLOTS = [
  { x: 18, y: 28 },
  { x: 64, y: 22 },
  { x: 42, y: 52 },
  { x: 76, y: 58 },
  { x: 22, y: 74 },
  { x: 56, y: 78 },
] as const;

export function RefereeTierToys({
  tier,
  quietSafetyMode,
  currentTension,
  refereeQuote,
  onChangeRefereeQuote,
  refereeVolume,
  onChangeRefereeReply,
  refereeRewrites,
  onAppendRefereeRewrite,
  onCopyText,
  copiedKey,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: RefereeTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);
  const holdTimerRef = useRef<number | null>(null);

  const [cftWorry, setCftWorry] = useState<string>(CFT_WORRY_PRESETS[0]);
  const [cftThanks, setCftThanks] = useState<string>(CFT_THANK_PRESETS[0]);
  const [cftDecision, setCftDecision] = useState<string>(CFT_DECISION_PRESETS[0]);
  const [step1Done, setStep1Done] = useState<boolean>(false);
  const [step2Done, setStep2Done] = useState<boolean>(false);
  const [step3Done, setStep3Done] = useState<boolean>(false);
  const [holdingMist, setHoldingMist] = useState<boolean>(false);
  const [cftSavedMsg, setCftSavedMsg] = useState<string>("");
  const [selectedCloudId, setSelectedCloudId] = useState<string>("");

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(holdTimerRef.current);
      }
    };
  }, []);

  const calmProgress = step3Done ? 1 : step2Done ? 0.72 : step1Done ? 0.35 : 0.08;
  const mistOpacity = isQuietLocked
    ? 0
    : step3Done
      ? 0
      : step2Done
        ? 0.14
        : step1Done
          ? 0.36
          : 0.62;

  const waveCaption = step3Done
    ? "声波已回落平稳，温和决定已落印"
    : step2Done
      ? "墨雾散开大半，选一句温和决定就能收尾"
      : step1Done
        ? "听懂它的担心后，按住或轻点拨散墨雾"
        : "先点一下它在替你担心什么，让急躁声波慢下来";

  const cftPreview = useMemo(
    () => buildCftProtectiveResponse({ worry: cftWorry, thanks: cftThanks, decision: cftDecision }),
    [cftWorry, cftThanks, cftDecision],
  );

  const criticThemes = useMemo(
    () => summarizeRecurringCriticThemes(refereeRewrites),
    [refereeRewrites],
  );

  const cloudWords = useMemo<CloudWordItem[]>(() => {
    if (!refereeRewrites.length) return [];
    const items: CloudWordItem[] = [];

    criticThemes.themes.forEach((theme, idx) => {
      const matching = refereeRewrites.filter((rec) => {
        const txt = `${rec.quote || ""} ${rec.note || ""}`;
        return (theme.sampleQuote && rec.quote === theme.sampleQuote) || txt.includes(theme.label.slice(0, 2));
      });
      const fallbackRec = matching[0] || refereeRewrites[idx % refereeRewrites.length];
      const tamedCount = Math.max(1, theme.count);
      // 调音次数越多，墨色越淡（0.90 逐步淡至 0.38）
      const inkOpacity = Math.max(0.38, Number((0.92 - Math.min(5, tamedCount) * 0.1).toFixed(2)));
      const avgVol = matching.length
        ? Number((matching.reduce((acc, r) => acc + r.volume, 0) / matching.length).toFixed(1))
        : criticThemes.avgVolume;

      items.push({
        id: `cloud-theme-${theme.key}`,
        word: theme.label,
        themeLabel: `已缓和 ${tamedCount} 次`,
        count: tamedCount,
        inkOpacity,
        counterReply: fallbackRec?.reply || "我已经尽力了，先给自己一点缓和空间。",
        sampleQuote: theme.sampleQuote || fallbackRec?.quote || "",
        avgVol,
      });
    });

    // Complement with distinct recent quotes up to 6 floating ink words
    for (const rec of refereeRewrites) {
      if (items.length >= 6) break;
      const shortQuote = rec.quote.trim().slice(0, 12);
      if (!shortQuote) continue;
      if (items.some((item) => item.sampleQuote === rec.quote.trim() || item.word === shortQuote)) {
        continue;
      }
      const inkOpacity = Math.max(0.4, Number((0.88 - (10 - Math.min(10, rec.volume)) * 0.045).toFixed(2)));
      items.push({
        id: `cloud-rec-${rec.id}`,
        word: shortQuote.length >= 12 ? `${shortQuote}…` : shortQuote,
        themeLabel: `曾调至 ${rec.volume} 格`,
        count: 1,
        inkOpacity,
        counterReply: rec.reply,
        sampleQuote: rec.quote,
        avgVol: rec.volume,
      });
    }

    return items;
  }, [criticThemes.avgVolume, criticThemes.themes, refereeRewrites]);

  const activeCloudWord = useMemo(() => {
    if (!cloudWords.length) return null;
    return cloudWords.find((w) => w.id === selectedCloudId) || cloudWords[0];
  }, [cloudWords, selectedCloudId]);

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l2") {
      onPreviewChange({
        headline: cftDecision || "听懂保护初衷三步缓和",
        detail: cftPreview || "完成三步拨雾即可合成友善回应",
        stampLabel: step3Done ? "已缓和" : step2Done ? "墨雾已散" : "调音中",
        stamped: step3Done,
      });
    } else {
      onPreviewChange({
        headline:
          criticThemes.totalCount > 0
            ? `平均降噪至 ${criticThemes.avgVolume} / 10`
            : "等待第一次调音留痕",
        detail: criticThemes.insightText,
        stampLabel: criticThemes.totalCount > 0 ? `已缓和 ${criticThemes.totalCount} 次` : "沉淀回看",
        stamped: criticThemes.totalCount > 0,
      });
    }
  }, [
    tier,
    cftDecision,
    cftPreview,
    step2Done,
    step3Done,
    criticThemes.avgVolume,
    criticThemes.insightText,
    criticThemes.totalCount,
    onPreviewChange,
  ]);

  function triggerMistClear() {
    setStep1Done(true);
    setStep2Done(true);
    setHoldingMist(false);
    setCftSavedMsg("已谢过它的提醒，墨雾散开一点，接着定一句温和决定。");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "mist-clear", origin: { x: 0.5, y: 0.3 } });
    }
  }

  function handleMistPointerDown() {
    if (isQuietLocked) {
      triggerMistClear();
      return;
    }
    setHoldingMist(true);
    if (holdTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(holdTimerRef.current);
    }
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      triggerMistClear();
    }, 600);
  }

  function handleMistPointerUp() {
    if (holdTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      // Short click also clears mist immediately so nobody gets stuck
      triggerMistClear();
    } else {
      setHoldingMist(false);
    }
  }

  function handleMistPointerCancel() {
    if (holdTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldingMist(false);
  }

  function handleSaveCftRewrite() {
    if (!cftPreview) {
      setCftSavedMsg("先挑一句它的担心、致谢或温和决定。");
      return;
    }
    const isoNow = nowIsoStamp();
    setStep1Done(true);
    setStep2Done(true);
    setStep3Done(true);
    onChangeRefereeReply(cftPreview);
    onAppendRefereeRewrite({
      id: `ref-cft-${Date.now()}`,
      quote: refereeQuote.trim(),
      volume: refereeVolume,
      reply: cftPreview,
      note: "听懂保护初衷三步回应",
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onCompleteStep("l2", "referee_mist_clear");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.36 } });
    }
    setCftSavedMsg("已缓和落印并存入调音记录，同步带入右侧。");
  }

  if (tier === "l2") {
    return (
      <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        {/* Visual Acoustic + Mist Stage */}
        <div className="s17-w15-wave-stage">
          <div className="cp-row-between">
            <label className="cp-label" htmlFor="cft-quote-input">
              三层水墨拨雾与声波缓和台
            </label>
            <InkStampSeal
              label="已缓和"
              stamped={step3Done}
              tone="celadon"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>

          <div className="s17-w15-mist-quote-wrap">
            {!isQuietLocked && mistOpacity > 0 ? (
              <div
                className="s17-w15-mist-veil"
                style={{ opacity: mistOpacity }}
                aria-hidden="true"
              />
            ) : null}
            <input
              id="cft-quote-input"
              type="text"
              className="cp-input s17-w15-mist-input"
              value={refereeQuote}
              onChange={(e) => onChangeRefereeQuote(e.target.value)}
              placeholder="写下耳边那句苛责原话"
            />
          </div>

          <InkBreathWave
            calmProgress={calmProgress}
            height={62}
            label={waveCaption}
            quietSafetyMode={quietSafetyMode}
            currentTension={currentTension}
          />

          <div className="s17-w15-step-dots" aria-hidden="true">
            <span className={`s17-w15-step-chip${step1Done ? " is-done" : ""}`}>1 听懂担心</span>
            <span className={`s17-w15-step-chip${step2Done ? " is-done" : ""}`}>2 谢过拨雾</span>
            <span className={`s17-w15-step-chip${step3Done ? " is-done" : ""}`}>3 温和决定</span>
          </div>
        </div>

        {/* Step 1: Compact Worry Cards */}
        <div className="cp-ws-section-flat">
          <span className="cp-label">第 1 步：它在替我担心什么（轻点一张）</span>
          <div className="s17-w15-card-grid" role="group" aria-label="保护初衷担心选项">
            {CFT_WORRY_PRESETS.map((preset) => {
              const active = cftWorry === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`s17-w15-choice-card${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    setCftWorry(preset);
                    setStep1Done(true);
                  }}
                >
                  {preset}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            className="cp-input"
            value={cftWorry}
            onChange={(e) => {
              setCftWorry(e.target.value);
              if (e.target.value.trim()) setStep1Done(true);
            }}
            placeholder="也可自己改一句它在担心的事"
            aria-label="它在替我担心什么"
          />
        </div>

        {/* Step 2: Press-and-Hold or Click Mist-Clear Action */}
        <div className="cp-ws-section-flat">
          <span className="cp-label">第 2 步：谢过提醒，拨散墨雾</span>
          <div className="cp-pills" role="group" aria-label="致谢保护初衷选项">
            {CFT_THANK_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`cp-pill${cftThanks === preset ? " is-active" : ""}`}
                aria-pressed={cftThanks === preset}
                onClick={() => setCftThanks(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="s17-w15-hold-row">
            <button
              type="button"
              className={`s17-w15-mist-btn${holdingMist ? " is-holding" : ""}${
                step2Done ? " is-cleared" : ""
              }`}
              onPointerDown={handleMistPointerDown}
              onPointerUp={handleMistPointerUp}
              onPointerLeave={handleMistPointerCancel}
              onPointerCancel={handleMistPointerCancel}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  triggerMistClear();
                }
              }}
            >
              <span className="s17-w15-mist-btn-fill" aria-hidden="true" />
              <span className="s17-w15-mist-btn-label">
                {step2Done
                  ? "已谢过提醒，墨雾散开"
                  : holdingMist
                    ? "正在拨散墨雾…"
                    : "长按或轻点：谢过提醒，拨散墨雾"}
              </span>
            </button>
          </div>
        </div>

        {/* Step 3: Concise Gentle Action & Stamp */}
        <div className="cp-ws-section-flat">
          <span className="cp-label">第 3 步：选一句温和现实的决定</span>
          <div className="cp-pills" role="group" aria-label="温和决定选项">
            {CFT_DECISION_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`cp-pill${cftDecision === preset ? " is-active" : ""}`}
                aria-pressed={cftDecision === preset}
                onClick={() => {
                  setCftDecision(preset);
                  setStep1Done(true);
                }}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="cp-input"
            value={cftDecision}
            onChange={(e) => setCftDecision(e.target.value)}
            aria-label="我现在温和决定"
          />

          {cftPreview ? (
            <div className="cp-ws-quote-preview s17-w15-preview-slip">
              <span className="cp-help">合成后的友善回应</span>
              <p className="cp-quote-serif">{cftPreview}</p>
            </div>
          ) : null}

          <div className="cp-row cp-row-tight">
            <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSaveCftRewrite}>
              落印存入调音记录
            </button>
            <button
              type="button"
              className="cp-btn cp-btn-ghost cp-btn-sm"
              onClick={() => onSwitchTier("l1")}
            >
              回「入门」调音台
            </button>
          </div>
          {cftSavedMsg ? (
            <p className="cp-ws-inline-notice" role="status" aria-live="polite">
              {cftSavedMsg}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  // ==================== L3: 沉淀 苛责词云淡墨退散画布 + 降噪弧表 + 完整保留既有记录 ====================
  const gaugePct =
    criticThemes.totalCount > 0 ? Math.max(0, Math.min(1, (10 - criticThemes.avgVolume) / 10)) : 0;
  const arcTotalLen = 157;
  const arcOffset = Number((arcTotalLen * (1 - gaugePct)).toFixed(1));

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
          <span className="cp-help">累计调音</span>
          <strong className="cp-tabular">{criticThemes.totalCount} 次</strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">平均降噪音量</span>
          <strong className="cp-tabular">
            {criticThemes.totalCount > 0 ? `${criticThemes.avgVolume} / 10` : "暂无"}
          </strong>
        </div>
        <div className="cp-ws-metric-cell">
          <span className="cp-help">降到 3 格及以下</span>
          <strong className="cp-tabular">{criticThemes.lowVolumeCount} 次</strong>
        </div>
      </div>

      <p className="cp-ws-lead-summary">{criticThemes.insightText}</p>

      {/* Visual Centerpiece: Fading Ink Word Cloud + Noise-Reduction Arc Gauge */}
      {criticThemes.totalCount > 0 ? (
        <div className="s17-w15-ref-visual-grid">
          {/* SVG Noise-Reduction Arc Gauge */}
          <div className="s17-w15-gauge-card">
            <span className="cp-help">降噪柔化弧度</span>
            <svg className="s17-w15-arc-svg" viewBox="0 0 120 74" aria-hidden="true">
              <path
                d="M 10 62 A 50 50 0 0 1 110 62"
                fill="none"
                stroke="var(--cp-line)"
                strokeWidth="8"
                strokeLinecap="round"
              />
              <path
                d="M 10 62 A 50 50 0 0 1 110 62"
                fill="none"
                stroke="var(--cp-primary)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={arcTotalLen}
                strokeDashoffset={arcOffset}
              />
              <text x="60" y="54" textAnchor="middle" className="s17-w15-arc-num">
                {criticThemes.avgVolume}
              </text>
              <text x="60" y="68" textAnchor="middle" className="s17-w15-arc-sub">
                平均音量 / 10
              </text>
            </svg>
            <span className="cp-help">调音越多，旧嗓门越难独占耳边</span>
          </div>

          {/* Fading Ink Word Cloud */}
          <div className="s17-w15-cloud-card">
            <div className="cp-row-between">
              <span className="cp-label">宣纸淡墨词云（越常缓和，墨色越淡）</span>
              <span className="cp-help">点词看回应用语</span>
            </div>
            <div className="s17-w15-cloud-canvas" role="group" aria-label="苛责主题淡墨词云">
              {cloudWords.map((item, idx) => {
                const pos = CLOUD_SLOTS[idx % CLOUD_SLOTS.length];
                const isSelected = activeCloudWord?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`s17-w15-cloud-word${isSelected ? " is-selected" : ""}`}
                    style={{
                      left: `${pos.x}%`,
                      top: `${pos.y}%`,
                      opacity: isSelected ? 1 : item.inkOpacity,
                    }}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedCloudId(item.id)}
                  >
                    <span>{item.word}</span>
                    <small>{item.themeLabel}</small>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Selected Floating Word Counter-Phrase Rice-Paper Note */}
      {activeCloudWord ? (
        <div className="s17-w15-cloud-note">
          <div className="cp-row-between">
            <strong>{activeCloudWord.word}（{activeCloudWord.themeLabel}）</strong>
            <button
              type="button"
              className="cp-topic-inline-action"
              onClick={() => onCopyText(`cloud-${activeCloudWord.id}`, activeCloudWord.counterReply)}
            >
              {copiedKey === `cloud-${activeCloudWord.id}` ? "已复制回应" : "复制温和回应"}
            </button>
          </div>
          {activeCloudWord.sampleQuote ? (
            <p className="cp-help">原句：“{activeCloudWord.sampleQuote}”</p>
          ) : null}
          <p className="cp-quote-serif">“{activeCloudWord.counterReply}”</p>
        </div>
      ) : null}

      {/* Preserved Top Harsh Themes Bars */}
      {criticThemes.themes.length > 0 ? (
        <div className="cp-ws-flat-list">
          {criticThemes.themes.map((item) => {
            const ratio = Math.round((item.count / Math.max(1, criticThemes.totalCount)) * 100);
            return (
              <div key={item.key} className="cp-ws-flat-row">
                <div className="cp-row-between">
                  <strong>{item.label}</strong>
                  <span className="cp-help cp-tabular">
                    出现 {item.count} 次（{ratio}%）
                  </span>
                </div>
                <div className="cp-exp-gap-track" aria-hidden="true">
                  <div
                    className="cp-ws-bar-fill is-celadon"
                    style={{ width: `${Math.max(8, ratio)}%` }}
                  />
                </div>
                {item.sampleQuote ? (
                  <span className="cp-help">常见原句：“{item.sampleQuote}”</span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="cp-row">
          <button
            type="button"
            className="cp-btn cp-btn-secondary cp-btn-sm"
            onClick={() => onSwitchTier("l1")}
          >
            去「入门」完成第一次调音
          </button>
        </div>
      )}

      {/* Preserved Recent Rewrite History */}
      {refereeRewrites.length > 0 ? (
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <span className="cp-label">近期调音改写记录</span>
            <span className="cp-help cp-tabular">共 {refereeRewrites.length} 条</span>
          </div>
          <div className="cp-ws-flat-list">
            {refereeRewrites.slice(0, 5).map((rec) => {
              const copyKey = `ref-l3-${rec.id}`;
              return (
                <div key={rec.id} className="cp-ws-flat-row">
                  <div className="cp-row-between">
                    <strong className="cp-tabular">音量 {rec.volume} / 10</strong>
                    <div className="cp-topic-tonight-actions">
                      <span className="cp-help cp-tabular">{formatDisplayTimestamp(rec.savedAt)}</span>
                      <button
                        type="button"
                        className="cp-topic-inline-action"
                        onClick={() => onCopyText(copyKey, rec.reply)}
                      >
                        {copiedKey === copyKey ? "已复制" : "复制"}
                      </button>
                    </div>
                  </div>
                  {rec.quote ? <p className="cp-help">原句：{rec.quote}</p> : null}
                  <p className="cp-topic-snapshot-note">回应：{rec.reply}</p>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {criticThemes.totalCount > 0 ? (
        <div className="cp-row cp-row-tight">
          <button
            type="button"
            className="cp-btn cp-btn-outline cp-btn-sm"
            onClick={() => {
              onCompleteStep("l3", "referee_cloud_review");
              if (!isQuietLocked) {
                particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.5 } });
              }
              setCftSavedMsg("已记下这次高频苛责主题回看。");
            }}
          >
            记下这次沉淀回看
          </button>
          {cftSavedMsg ? <span className="cp-help">{cftSavedMsg}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
