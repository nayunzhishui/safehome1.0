// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 工坊 10（失控后 3 步去羞耻修复）全三阶触感互动模块（E-102 / E-061 / E-112）：
// 严格 <=7 降温门禁：未点选或 >=8 时硬拦截修复书写，>=8 同步进入纯白零粒子着陆暂停与 DK-09 四条官方热线；
// 入门：三块温润拼接修复卡（1 认急了 + 2 不是孩子不好 + 3 下一步轻约定）+ 防反噬边界守卫；
// 深化：宣纸封缄收藏至今晚试一句 + 六步拆解日记直达桥（P2-04 隐私红线：绝不将用户文本放入 URL Query，仅写 sessionStorage）；
// 沉淀：亲子回暖手账折页（完整保留 repair_records、回暖标签与细节记录，零数值打分）。

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../../router";
import { triggerQuickCardModal } from "../../CompanionShell";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import { nowIsoStamp, type RepairRecord } from "../perfectionismCloudSync";
import {
  buildRepairHistoryView,
  buildRepairThreeStepPhrase,
  DK09_OFFICIAL_HOTLINES,
  evaluateRepairCoolingGuard,
  getRepairTemplateForStage,
  REPAIR_BOUNDARY_REMINDERS,
  REPAIR_TEMP_PRESETS,
  REPAIR_WARMTH_TAGS,
  type ChildStageId,
  type FullWorkshopKey,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface RepairTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface RepairTierToysProps {
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  quietSafetyMode: boolean;
  repairTemp: number | null;
  onChangeRepairTemp: (value: number | null) => void;
  repairRecords: RepairRecord[];
  onAppendRepairRecord: (record: RepairRecord) => void;
  onUpdateRepairRecord: (id: string, patch: Partial<RepairRecord>) => void;
  onSaveTonightPhrase: (phrase: string) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchWorkshop: (next: FullWorkshopKey) => void;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: WorkshopTierKey, stampCode?: string) => void;
  onPreviewChange?: (preview: RepairTierPreviewPayload) => void;
}

const SCORE_SCALE_0_TO_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const REPAIR_DIARY_BRIDGE_SESSION_KEY = "safehome:web:repairDiaryBridge";

const BACKFIRE_HINT_RE = /但是因为你|还不是因为你|都怪你|原谅妈妈吗|原谅爸爸吗|你不生气了吧/;

export function RepairTierToys({
  tier,
  childStage,
  quietSafetyMode,
  repairTemp,
  onChangeRepairTemp,
  repairRecords,
  onAppendRepairRecord,
  onUpdateRepairRecord,
  onSaveTonightPhrase,
  onCopyText,
  copiedKey,
  onSwitchWorkshop,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: RepairTierToysProps) {
  const repairGuard = useMemo(() => evaluateRepairCoolingGuard(repairTemp), [repairTemp]);
  const isOverheated = repairTemp !== null && repairTemp >= 8;
  const effectiveQuiet = Boolean(quietSafetyMode || isOverheated);
  const { isQuietLocked } = useQuietSafetyMotion(effectiveQuiet, repairTemp ?? 0);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  const repairStageTpl = useMemo(() => getRepairTemplateForStage(childStage), [childStage]);
  const [repairStep1, setRepairStep1] = useState<string>(() => repairStageTpl.step1Ack);
  const [repairStep2, setRepairStep2] = useState<string>(() => repairStageTpl.step2Separate);
  const [repairStep3, setRepairStep3] = useState<string>(() => repairStageTpl.step3Next);
  const [repairEditedManual, setRepairEditedManual] = useState<boolean>(false);
  const [repairGroundRunning, setRepairGroundRunning] = useState<boolean>(false);
  const [repairGroundLeft, setRepairGroundLeft] = useState<number>(60);
  const [envelopeSealed, setEnvelopeSealed] = useState<boolean>(false);
  const [repairStatusMsg, setRepairStatusMsg] = useState<string>("");
  const [warmthNoteDrafts, setWarmthNoteDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!repairEditedManual) {
      setRepairStep1(repairStageTpl.step1Ack);
      setRepairStep2(repairStageTpl.step2Separate);
      setRepairStep3(repairStageTpl.step3Next);
    }
  }, [repairStageTpl, repairEditedManual]);

  useEffect(() => {
    if (!repairGroundRunning) return;
    const id = window.setInterval(() => {
      setRepairGroundLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [repairGroundRunning]);

  useEffect(() => {
    if (repairGroundRunning && repairGroundLeft === 0) setRepairGroundRunning(false);
  }, [repairGroundRunning, repairGroundLeft]);

  const repairFullPhrase = useMemo(
    () =>
      buildRepairThreeStepPhrase({
        step1Ack: repairStep1,
        step2Separate: repairStep2,
        step3Next: repairStep3,
      }),
    [repairStep1, repairStep2, repairStep3],
  );
  const hasBackfirePattern = useMemo(
    () => BACKFIRE_HINT_RE.test(repairFullPhrase),
    [repairFullPhrase],
  );
  const repairHistory = useMemo(() => buildRepairHistoryView(repairRecords), [repairRecords]);

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l1") {
      onPreviewChange({
        headline: isOverheated
          ? `温度 ${repairTemp} / 10，先完成 1 分钟着陆暂停`
          : !repairGuard.canWrite
            ? "先点选此刻紧绷温度（确认 <= 7 分再写修复）"
            : repairFullPhrase || "拼合三块温润修复卡",
        detail: isOverheated
          ? "已自动开启纯白静音安全保护，暂不硬写修复"
          : repairGuard.canWrite
            ? "守住不含「但是因为你」、不求孩子反过来安慰家长"
            : "确认已经缓下来，修复才不会变成二次拉扯",
        stampLabel: isOverheated
          ? "先着陆"
          : repairGuard.canWrite
            ? "已达可写温度"
            : "待测温度",
        stamped: repairGuard.canWrite && Boolean(repairFullPhrase),
      });
      return;
    }
    if (tier === "l2") {
      onPreviewChange({
        headline: repairGuard.canWrite
          ? repairHistory[0]?.fullPhrase || repairFullPhrase || "把三步修复封缄存入今晚试一句"
          : "确认已降到 7 分及以下后可封缄收藏",
        detail: "也可无痕直达六步拆解日记理清触发链",
        stampLabel: envelopeSealed ? "已封缄收藏" : "待封缄",
        stamped: envelopeSealed,
      });
      return;
    }
    onPreviewChange({
      headline:
        repairHistory.length > 0
          ? `亲子回暖手账折页已留存 ${repairHistory.length} 次温和重连`
          : "亲子回暖手账折页",
      detail: "只轻勾真实回暖瞬间，绝不给亲子关系打分",
      stampLabel: repairHistory.length > 0 ? "温和重连" : "沉淀留档",
      stamped: repairHistory.length > 0,
    });
  }, [
    tier,
    isOverheated,
    repairTemp,
    repairGuard.canWrite,
    repairFullPhrase,
    repairHistory,
    envelopeSealed,
    onPreviewChange,
  ]);

  function handleSaveRepairRecord() {
    if (!repairGuard.canWrite) return;
    if (!repairFullPhrase) {
      setRepairStatusMsg("请至少填好第一块「认急了」，再保存这句温和修复话术。");
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendRepairRecord({
      id: `rep-${Date.now()}`,
      kind: "conflict_repair",
      source: "web_repair",
      stage: childStage,
      temp: repairGuard.temp,
      step1_ack: repairStep1.trim(),
      step2_separate: repairStep2.trim(),
      step3_next: repairStep3.trim(),
      full_phrase: repairFullPhrase,
      warmth_tags: [],
      warmth_note: "",
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onCompleteStep("l1", "repair_card_save");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.6 } });
    }
    setRepairStatusMsg("已保存这句三步温和修复话术，可到「深化」封缄存入今晚试一句。");
  }

  function handleSealIntoTonight() {
    if (!repairGuard.canWrite) return;
    const target = repairHistory[0]?.fullPhrase || repairFullPhrase;
    if (!target) return;
    onSaveTonightPhrase(target);
    setEnvelopeSealed(true);
    onCompleteStep("l2", "repair_tonight_seal");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.42 } });
    }
    setRepairStatusMsg("已用宣纸封缄存入右侧「今晚试一句」收藏清单。");
  }

  function handlePrepareSixStepBridge() {
    // CRITICAL P2-04 PRIVACY RULE: NEVER put user free text into URL query string!
    // Store only an ephemeral local hint in sessionStorage; navigate cleanly to /companion/diary?mode=six_step.
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(
        REPAIR_DIARY_BRIDGE_SESSION_KEY,
        JSON.stringify({
          source: "repair_l2",
          stage: childStage,
          temp: repairGuard.temp,
          savedAt: nowIsoStamp(),
        }),
      );
    } catch {
      // Ignore sessionStorage quota or privacy mode errors
    }
  }

  function handleToggleWarmthTag(recordId: string, currentTags: string[], tag: string) {
    const exists = currentTags.includes(tag);
    const nextTags = exists ? currentTags.filter((t) => t !== tag) : [...currentTags, tag];
    onUpdateRepairRecord(recordId, {
      warmth_tags: nextTags,
      updatedAt: nowIsoStamp(),
    });
    if (!exists) {
      onCompleteStep("l3", "repair_warmth_seal");
      if (!isQuietLocked) {
        particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.48 } });
      }
    }
  }

  function handleSaveWarmthNote(recordId: string) {
    const note = String(warmthNoteDrafts[recordId] || "").trim();
    onUpdateRepairRecord(recordId, {
      warmth_note: note,
      updatedAt: nowIsoStamp(),
    });
    onCompleteStep("l3", "repair_warmth_seal");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.55, y: 0.55 } });
    }
    setRepairStatusMsg("已更新亲子回暖手账轻记录。");
  }

  // Shared Top <= 7 Temperature Gate for L1 and L2
  const coolingGateHeader = (tier === "l1" || tier === "l2") && (
    <div className="cp-ws-section-flat">
      <div className="cp-row-between">
        <span className="cp-label">强制前置核对：先选此刻紧绷温度（须降到 7 分及以下再写修复）</span>
        <strong className="cp-referee-vol-readout cp-tabular">
          {repairTemp === null ? "尚未点选" : `${repairTemp} / 10`}
        </strong>
      </div>
      <div className="cp-pills" role="group" aria-label="快捷选择紧绷温度">
        {REPAIR_TEMP_PRESETS.map((preset) => (
          <button
            key={preset.value}
            type="button"
            className={`cp-pill${repairTemp === preset.value ? " is-active" : ""}`}
            aria-pressed={repairTemp === preset.value}
            onClick={() => onChangeRepairTemp(preset.value)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <div className="cp-ws-score-row" role="group" aria-label="0 到 10 分紧绷温度选择">
        <span className="cp-help">精确分值：</span>
        {SCORE_SCALE_0_TO_10.map((score) => (
          <button
            key={score}
            type="button"
            className={`cp-ws-score-btn cp-tabular${repairTemp === score ? " is-active" : ""}${
              score >= 8 ? " is-high" : ""
            }`}
            aria-pressed={repairTemp === score}
            onClick={() => onChangeRepairTemp(score)}
          >
            {score}
          </button>
        ))}
      </div>

      {/* >=8 Pure-White Zero-Particle Lock + DK-09 4 Hotlines / Unset Guard */}
      {repairGuard.blocked ? (
        <div
          className={`cp-exp-boundary-note${
            repairGuard.needsGrounding ? " s17-w610-crisis-ground" : ""
          }`}
          role={repairGuard.needsGrounding ? "alert" : "status"}
          aria-live={repairGuard.needsGrounding ? "assertive" : "polite"}
        >
          <div className="cp-row-between">
            <strong>
              {repairGuard.needsGrounding
                ? `温度已到 ${repairGuard.temp} 分：先完成 1 分钟着陆暂停，暂不硬写修复（已静默动效）`
                : "先确认自己已经缓到 7 分及以下"}
            </strong>
            {repairGuard.needsGrounding ? (
              <span className="cp-help cp-tabular">
                {repairGroundLeft > 0 ? `剩余 ${repairGroundLeft} 秒` : "已完成 1 分钟着陆"}
              </span>
            ) : null}
          </div>
          <p className="cp-experiment-boundary-copy">{repairGuard.message}</p>
          {repairGuard.needsGrounding ? (
            <>
              <div className="cp-row cp-row-tight">
                <button
                  type="button"
                  className="cp-btn cp-btn-warm cp-btn-sm"
                  onClick={() => {
                    if (repairGroundLeft === 0) setRepairGroundLeft(60);
                    setRepairGroundRunning((prev) => !prev);
                  }}
                >
                  {repairGroundRunning
                    ? "暂停着陆"
                    : repairGroundLeft === 0
                      ? "再着陆 1 分钟"
                      : "开始 1 分钟着陆"}
                </button>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={() => onSwitchWorkshop("up")}
                >
                  切到「先降温」稳住身体
                </button>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={() => triggerQuickCardModal({ group: "heat" })}
                >
                  3 秒急救卡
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
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  // ==================== TIER L1 ====================
  if (tier === "l1") {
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
          currentTension={repairTemp ?? 0}
        />

        {coolingGateHeader}

        {repairGuard.canWrite ? (
          <div className="cp-stack">
            <div className="cp-ws-principle-banner" role="note">
              <div className="cp-row-between">
                <strong>温和修复的两条防反噬边界</strong>
                <span className="cp-ws-soft-tag">不含「但是因为你」 / 不求孩子反过来安慰家长</span>
              </div>
              <ul className="cp-ws-plain-list">
                {REPAIR_BOUNDARY_REMINDERS.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="cp-row-between">
              <span className="cp-help">已按当前学段带入三块拼图参考，可按你平时的口吻微调</span>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => {
                  setRepairStep1(repairStageTpl.step1Ack);
                  setRepairStep2(repairStageTpl.step2Separate);
                  setRepairStep3(repairStageTpl.step3Next);
                  setRepairEditedManual(false);
                }}
              >
                重置为学段参考话术
              </button>
            </div>

            {/* Tactile Centerpiece: 三块温润拼接修复卡 */}
            <div className="s17-w610-puzzle-stage">
              <div className="s17-w610-puzzle-strip is-step-1">
                <div className="cp-row-between">
                  <label className="s17-w610-puzzle-head" htmlFor="repair-step1">
                    <span className="s17-w610-puzzle-num cp-tabular">1</span>
                    <span>认急了（只认语气太冲，不自我攻击）</span>
                  </label>
                  <span className="cp-help">第一块</span>
                </div>
                <textarea
                  id="repair-step1"
                  className="cp-textarea cp-phrase-composer-textarea"
                  value={repairStep1}
                  onChange={(e) => {
                    setRepairStep1(e.target.value);
                    setRepairEditedManual(true);
                  }}
                />
              </div>

              <div className="s17-w610-puzzle-joiner" aria-hidden="true">
                <span>衔接</span>
              </div>

              <div className="s17-w610-puzzle-strip is-step-2">
                <div className="cp-row-between">
                  <label className="s17-w610-puzzle-head" htmlFor="repair-step2">
                    <span className="s17-w610-puzzle-num cp-tabular">2</span>
                    <span>不是孩子不好（把情绪和孩子本身分开）</span>
                  </label>
                  <span className="cp-help">第二块</span>
                </div>
                <textarea
                  id="repair-step2"
                  className="cp-textarea cp-phrase-composer-textarea"
                  value={repairStep2}
                  onChange={(e) => {
                    setRepairStep2(e.target.value);
                    setRepairEditedManual(true);
                  }}
                />
              </div>

              <div className="s17-w610-puzzle-joiner" aria-hidden="true">
                <span>衔接</span>
              </div>

              <div className="s17-w610-puzzle-strip is-step-3">
                <div className="cp-row-between">
                  <label className="s17-w610-puzzle-head" htmlFor="repair-step3">
                    <span className="s17-w610-puzzle-num cp-tabular">3</span>
                    <span>下一步轻约定（只定一件可执行的小步骤）</span>
                  </label>
                  <span className="cp-help">第三块</span>
                </div>
                <textarea
                  id="repair-step3"
                  className="cp-textarea cp-phrase-composer-textarea"
                  value={repairStep3}
                  onChange={(e) => {
                    setRepairStep3(e.target.value);
                    setRepairEditedManual(true);
                  }}
                />
              </div>
            </div>

            {hasBackfirePattern ? (
              <div className="cp-exp-boundary-note" role="status">
                <strong>轻提醒：留意是否带上了翻旧账或求安慰口吻</strong>
                <p className="cp-experiment-boundary-copy">
                  把「但是因为你」或求孩子反过来安抚自己的词拿掉，这句修复会更有力量也更让孩子安心。
                </p>
              </div>
            ) : null}

            {/* Live Assembled Warm Repair Card */}
            {repairFullPhrase ? (
              <div className="s17-w610-assembled-card">
                <div className="cp-row-between">
                  <span className="s17-w610-kicker">完整拼接好的温润修复卡</span>
                  <div className="cp-topic-tonight-actions">
                    <InkStampSeal
                      label="不含翻旧账"
                      stamped={!hasBackfirePattern}
                      tone="celadon"
                      size="sm"
                      quietSafetyMode={effectiveQuiet}
                      currentTension={repairTemp ?? 0}
                    />
                    <button
                      type="button"
                      className="cp-topic-inline-action"
                      onClick={() => onCopyText("repair-full-phrase", repairFullPhrase)}
                    >
                      {copiedKey === "repair-full-phrase" ? "已复制" : "复制完整话术"}
                    </button>
                  </div>
                </div>
                <p className="cp-quote-serif s17-w610-assembled-quote">“{repairFullPhrase}”</p>
                <span className="cp-help">
                  防反噬护栏：不含「但是因为你」 / 不求孩子反过来安慰家长
                </span>
              </div>
            ) : null}

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleSaveRepairRecord}
              >
                保存这句三步温和修复
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => onSwitchTier("l2")}
              >
                去「深化」宣纸封缄收藏 →
              </button>
            </div>
            {repairStatusMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {repairStatusMsg}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== TIER L2: 宣纸封缄收藏 × 六步日记直达桥 ====================
  if (tier === "l2") {
    const activeRepairPhrase = repairHistory[0]?.fullPhrase || repairFullPhrase;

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
          currentTension={repairTemp ?? 0}
        />

        {coolingGateHeader}

        {repairGuard.canWrite ? (
          <div className="cp-stack">
            {/* Tactile Centerpiece: 宣纸封缄信笺 */}
            <div className={`s17-w610-envelope-stage${envelopeSealed ? " is-sealed" : ""}`}>
              <div className="s17-w610-envelope-flap" aria-hidden="true" />
              <div className="s17-w610-envelope-body">
                <div className="cp-row-between">
                  <span className="s17-w610-kicker">宣纸封缄收藏（开口前扫一眼就不乱）</span>
                  <InkStampSeal
                    label={envelopeSealed ? "已封缄" : "待封缄"}
                    stamped={envelopeSealed}
                    tone="vermilion"
                    size="sm"
                    quietSafetyMode={effectiveQuiet}
                    currentTension={repairTemp ?? 0}
                  />
                </div>
                <p className="cp-quote-serif s17-w610-assembled-quote">
                  “{activeRepairPhrase}”
                </p>
                <div className="cp-row cp-row-tight">
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary"
                    onClick={handleSealIntoTonight}
                  >
                    {envelopeSealed ? "已封缄存入「今晚试一句」" : "宣纸封缄，存入「今晚试一句」"}
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={() => onCopyText("repair-l2-copy", activeRepairPhrase)}
                  >
                    {copiedKey === "repair-l2-copy" ? "已复制" : "复制这句"}
                  </button>
                </div>
                {repairStatusMsg ? (
                  <p className="cp-ws-inline-notice" role="status">
                    {repairStatusMsg}
                  </p>
                ) : null}
              </div>
            </div>

            {/* Privacy-Clean Six-Step Diary Bridge (ZERO user text in URL query string!) */}
            <div className="s17-w610-diary-bridge">
              <div className="cp-stack-xs">
                <span className="cp-label">情绪彻底平稳后，想把刚才的触发链理清楚？</span>
                <p className="cp-help">
                  如果此刻已经完全缓过气，想复盘是什么念头和身体信号一起推高了火气，可以无痕直达六步拆解日记慢慢写开（隐私保护：地址栏绝不携带你的文字内容）。
                </p>
              </div>
              <div className="cp-row">
                <AppLink
                  to="/companion/diary?mode=six_step"
                  className="cp-btn cp-btn-outline"
                  onClick={handlePrepareSixStepBridge}
                >
                  前往六步拆解日记 →
                </AppLink>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== TIER L3: 亲子回暖手账折页（零数值打分） ====================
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
        currentTension={repairTemp ?? 0}
      />

      <div className="cp-ws-section-flat">
        <div className="cp-row-between">
          <div>
            <span className="cp-label">亲子回暖手账折页（只轻勾真实感受，绝不打分）</span>
            <p className="cp-help">
              每一次愿意在降温后补一句温和修复，都在帮孩子记住「争执之后依然可以安心重连」。
            </p>
          </div>
          <InkStampSeal
            label={`温和重连 ${repairHistory.length} 次`}
            stamped={repairHistory.length > 0}
            tone="celadon"
            size="sm"
            quietSafetyMode={effectiveQuiet}
            currentTension={repairTemp ?? 0}
          />
        </div>

        {repairHistory.length === 0 ? (
          <div className="cp-stack-sm">
            <p className="cp-help">
              先在「入门」确认温度降到 7 分及以下并保存一次三步修复，之后可以回到这里轻轻勾下回暖瞬间。
            </p>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => onSwitchTier("l1")}
              >
                回「入门」写一句温和修复
              </button>
            </div>
          </div>
        ) : (
          <div className="s17-w610-repair-folio-list">
            {repairHistory.map((item) => {
              const noteDraft =
                warmthNoteDrafts[item.id] !== undefined
                  ? warmthNoteDrafts[item.id]
                  : item.warmthNote;
              const copyId = `rep-folio-${item.id}`;
              return (
                <article key={item.id} className="s17-w610-repair-folio">
                  <div className="cp-row-between">
                    <div className="cp-topic-tonight-actions">
                      <span className="cp-ws-soft-tag">{item.tempLabel}</span>
                      <span className="cp-help cp-tabular">{item.savedAt}</span>
                    </div>
                    <div className="cp-topic-tonight-actions">
                      {item.warmthTags.length > 0 ? (
                        <InkStampSeal
                          label="已回暖"
                          sublabel={`${item.warmthTags.length} 处`}
                          tone="celadon"
                          size="sm"
                          quietSafetyMode={effectiveQuiet}
                          currentTension={repairTemp ?? 0}
                        />
                      ) : null}
                      <button
                        type="button"
                        className="cp-topic-inline-action"
                        onClick={() => onCopyText(copyId, item.fullPhrase)}
                      >
                        {copiedKey === copyId ? "已复制" : "复制"}
                      </button>
                    </div>
                  </div>

                  <p className="cp-quote-serif s17-w610-folio-quote">“{item.fullPhrase}”</p>

                  <div className="cp-pills" role="group" aria-label="勾选修复后回暖标签">
                    {REPAIR_WARMTH_TAGS.map((tag) => {
                      const active = item.warmthTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={`cp-pill${active ? " is-active" : ""}`}
                          aria-pressed={active}
                          onClick={() => handleToggleWarmthTag(item.id, item.warmthTags, tag)}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>

                  <div className="cp-row cp-row-tight">
                    <input
                      type="text"
                      className="cp-input"
                      value={noteDraft}
                      onChange={(e) =>
                        setWarmthNoteDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="可选：补记一句当时孩子或自己的回暖小细节"
                      aria-label="回暖小细节"
                    />
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => handleSaveWarmthNote(item.id)}
                    >
                      保存回看
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {repairStatusMsg ? (
          <p className="cp-ws-inline-notice" role="status">
            {repairStatusMsg}
          </p>
        ) : null}
      </div>
    </div>
  );
}
