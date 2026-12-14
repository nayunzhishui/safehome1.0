// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 工坊 6（规则松动与三层拆解）全三阶触感互动模块（E-113）：
// 入门：物理松紧拉杆（100% 刚性「必须」滑向弹性「指南」实时柔化卡片与边界）+ 互动三层抽屉失误拆解；
// 深化：4 情境疲惫例外转盘（作业 / 睡前 / 吃饭 / 周末）+ 弹性例外落印；
// 沉淀：可筛选弹性家规手账贴纸墙（完整保留 rule_rewrites 汇总、整页复制与安全照护红线）。

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  InkParticleCanvas,
  InkStampSeal,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
} from "../InkWashFx";
import { nowIsoStamp, type RuleRewriteRecord } from "../perfectionismCloudSync";
import {
  buildErrorThreeLayersSummary,
  buildFatigueExceptionLibrary,
  buildFlexibleFamilyGuideBook,
  buildFlexibleGuidePreview,
  detectRigidWords,
  ERROR_CHILD_ACCEPTED_PRESETS,
  ERROR_LOAD_OPTIONS,
  formatDisplayTimestamp,
  getRuleWorkshopPresets,
  RULE_EXCEPTION_SCENES,
  RULE_SAFETY_RED_LINE,
  type ChildStageId,
  type RuleSubMode,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface RuleTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface RuleTierToysProps {
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  quietSafetyMode: boolean;
  currentTension: number;
  ruleSubMode: RuleSubMode;
  onChangeRuleSubMode: (mode: RuleSubMode) => void;
  ruleRewrites: RuleRewriteRecord[];
  onAppendRuleRewrite: (record: RuleRewriteRecord) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: WorkshopTierKey, stampCode?: string) => void;
  onPreviewChange?: (preview: RuleTierPreviewPayload) => void;
}

interface WheelSector {
  scene: string;
  shortHint: string;
  angleDeg: number;
  pathD: string;
  labelX: number;
  labelY: number;
}

const WHEEL_SECTORS: readonly WheelSector[] = [
  {
    scene: RULE_EXCEPTION_SCENES[0] || "作业",
    shortHint: "卡壳或电量见底",
    angleDeg: -45,
    pathD: "M 110 110 L 110 16 A 94 94 0 0 1 204 110 Z",
    labelX: 152,
    labelY: 72,
  },
  {
    scene: RULE_EXCEPTION_SCENES[1] || "睡前",
    shortHint: "太累先护气氛",
    angleDeg: 45,
    pathD: "M 110 110 L 204 110 A 94 94 0 0 1 110 204 Z",
    labelX: 152,
    labelY: 154,
  },
  {
    scene: RULE_EXCEPTION_SCENES[2] || "吃饭",
    shortHint: "精简稳妥即可",
    angleDeg: 135,
    pathD: "M 110 110 L 110 204 A 94 94 0 0 1 16 110 Z",
    labelX: 68,
    labelY: 154,
  },
  {
    scene: RULE_EXCEPTION_SCENES[3] || "周末",
    shortHint: "留白允许偷懒",
    angleDeg: -135,
    pathD: "M 110 110 L 16 110 A 94 94 0 0 1 110 16 Z",
    labelX: 68,
    labelY: 72,
  },
];

type WallCategoryFilter = "all" | "guide" | "error" | string;

export function RuleTierToys({
  tier,
  childStage,
  quietSafetyMode,
  currentTension,
  ruleSubMode,
  onChangeRuleSubMode,
  ruleRewrites,
  onAppendRuleRewrite,
  onCopyText,
  copiedKey,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: RuleTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  const rulePresets = useMemo(() => getRuleWorkshopPresets(childStage), [childStage]);
  const [rigidText, setRigidText] = useState<string>(() => rulePresets.rigidRules[0] || "");
  const [exceptionText, setExceptionText] = useState<string>(
    () => rulePresets.exceptionClauses[0] || "",
  );
  const [ruleEditedManual, setRuleEditedManual] = useState<boolean>(false);
  const [customGuideText, setCustomGuideText] = useState<string>("");
  // 100 = 刚性「必须」, 0 = 弹性「指南」
  const [rigidityLevel, setRigidityLevel] = useState<number>(78);
  const prevRigidityRef = useRef<number>(78);
  const [guideStamped, setGuideStamped] = useState<boolean>(false);

  // L1 Error Three-Layer Drawers
  const [openDrawerIdx, setOpenDrawerIdx] = useState<number>(0);
  const [expandAllDrawers, setExpandAllDrawers] = useState<boolean>(false);
  const [errorFact, setErrorFact] = useState<string>("");
  const [errorLoads, setErrorLoads] = useState<string[]>([]);
  const [errorSkillNote, setErrorSkillNote] = useState<string>("");
  const [errorConviction, setErrorConviction] = useState<string>(
    "我这个家长怎么连这点小事都处理不好",
  );
  const [errorStripped, setErrorStripped] = useState<boolean>(false);
  const [errorChildAccepted, setErrorChildAccepted] = useState<string>(
    ERROR_CHILD_ACCEPTED_PRESETS[0],
  );
  const [errorNextStep, setErrorNextStep] = useState<string>("");

  // L2 Wheel
  const [activeExceptionScene, setActiveExceptionScene] = useState<string>(
    RULE_EXCEPTION_SCENES[0],
  );
  const [customExceptionInput, setCustomExceptionInput] = useState<string>("");
  const [exceptionStamped, setExceptionStamped] = useState<boolean>(false);

  // L3 Filterable Sticker Wall
  const [wallFilter, setWallFilter] = useState<WallCategoryFilter>("all");
  const [ruleStatusMsg, setRuleStatusMsg] = useState<string>("");

  useEffect(() => {
    if (!ruleEditedManual) {
      setRigidText(rulePresets.rigidRules[0] || "");
      setExceptionText(rulePresets.exceptionClauses[0] || "");
      setCustomGuideText("");
    }
  }, [rulePresets, ruleEditedManual]);

  const detectedRigidWords = useMemo(() => detectRigidWords(rigidText), [rigidText]);
  const autoGuidePreview = useMemo(
    () => buildFlexibleGuidePreview({ rigidRule: rigidText, exceptionClause: exceptionText }),
    [rigidText, exceptionText],
  );
  const effectiveGuidePreview = customGuideText.trim() || autoGuidePreview;

  const combinedNextStep = useMemo(() => {
    const parts = [errorSkillNote.trim(), errorNextStep.trim()].filter(Boolean);
    return parts.join("；");
  }, [errorSkillNote, errorNextStep]);

  const errorSummary = useMemo(
    () =>
      buildErrorThreeLayersSummary({
        fact: errorFact,
        loads: errorLoads,
        selfConviction: errorConviction,
        stripped: errorStripped,
        nextStep: combinedNextStep,
      }),
    [errorFact, errorLoads, errorConviction, errorStripped, combinedNextStep],
  );

  const fatigueLibrary = useMemo(
    () => buildFatigueExceptionLibrary(ruleRewrites, activeExceptionScene),
    [ruleRewrites, activeExceptionScene],
  );
  const familyGuideBook = useMemo(() => buildFlexibleFamilyGuideBook(ruleRewrites), [ruleRewrites]);

  const errorRecords = useMemo(
    () =>
      ruleRewrites
        .filter((item) => item && item.kind === "error")
        .map((item, idx) => ({
          id: String(item.id || `err-wall-${idx}`),
          fact: String(item.fact || "").trim(),
          summary: String(item.summary || item.fact || "").trim(),
          loads: Array.isArray(item.loads) ? item.loads : [],
          stripped: Boolean(item.stripped),
          savedAt: formatDisplayTimestamp(item.savedAt),
        })),
    [ruleRewrites],
  );

  // Compute physical softening properties from rigidityLevel (100 rigid -> 0 flexible)
  const loosenRatio = (100 - rigidityLevel) / 100;
  const softRadiusPx = Math.round(6 + loosenRatio * 18);
  const loosenBandLabel =
    rigidityLevel >= 70 ? "刚性「必须」" : rigidityLevel >= 36 ? "正在松绑" : "弹性「指南」";
  const liveStageText = useMemo(() => {
    if (rigidityLevel >= 70) {
      return rigidText.trim() || "写下或点选一条把你勒紧的死规条";
    }
    if (rigidityLevel >= 36) {
      const softened = buildFlexibleGuidePreview({
        rigidRule: rigidText,
        exceptionClause: "电量不足时允许先停一停再看",
      });
      return softened || rigidText.trim();
    }
    return effectiveGuidePreview;
  }, [rigidityLevel, rigidText, effectiveGuidePreview]);

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l1") {
      if (ruleSubMode === "guide") {
        onPreviewChange({
          headline: effectiveGuidePreview || "把日常死规条松动成带疲惫余地的灵活指南",
          detail: `当前拉杆：${loosenBandLabel}（松动度 ${Math.round(loosenRatio * 100)}%）`,
          stampLabel: guideStamped || rigidityLevel <= 35 ? "弹性指南" : "待松动",
          stamped: guideStamped || rigidityLevel <= 35,
        });
      } else {
        onPreviewChange({
          headline: errorSummary.reframedSentence || "把这一次的小事、还在练的能力与整个人分开",
          detail: errorStripped ? "已划掉多余自我定罪" : "轻点三层抽屉逐层拆开",
          stampLabel: errorStripped ? "已去定罪" : "三层拆解",
          stamped: errorStripped,
        });
      }
      return;
    }
    if (tier === "l2") {
      onPreviewChange({
        headline: `「${activeExceptionScene}」低电量弹性例外条款`,
        detail: `已收录 ${fatigueLibrary.customCount} 条疲惫例外（护住安全照护红线）`,
        stampLabel: exceptionStamped || fatigueLibrary.customCount > 0 ? "弹性例外" : "待落印",
        stamped: exceptionStamped || fatigueLibrary.customCount > 0,
      });
      return;
    }
    const totalLoosened = familyGuideBook.guideCount + familyGuideBook.exceptionCount;
    onPreviewChange({
      headline:
        totalLoosened > 0
          ? `已攒下 ${familyGuideBook.guideCount} 条弹性指南与 ${familyGuideBook.exceptionCount} 条疲惫例外`
          : "我的弹性家规手账贴纸墙",
      detail: "可按场景筛选或一键整页复制到家庭备忘",
      stampLabel: totalLoosened > 0 ? `已松动 ${totalLoosened} 条` : "沉淀留档",
      stamped: totalLoosened > 0,
    });
  }, [
    tier,
    ruleSubMode,
    effectiveGuidePreview,
    loosenBandLabel,
    loosenRatio,
    guideStamped,
    rigidityLevel,
    errorSummary.reframedSentence,
    errorStripped,
    activeExceptionScene,
    fatigueLibrary.customCount,
    exceptionStamped,
    familyGuideBook.guideCount,
    familyGuideBook.exceptionCount,
    onPreviewChange,
  ]);

  function handleChangeRigidity(next: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(next)));
    const prev = prevRigidityRef.current;
    prevRigidityRef.current = clamped;
    setRigidityLevel(clamped);
    if (prev > 35 && clamped <= 35 && !isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.35 } });
    }
  }

  function handleSaveRuleGuide() {
    const r = rigidText.trim();
    if (!r) {
      setRuleStatusMsg("先写下或点选一条平时把你绷得很紧的死规条。");
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendRuleRewrite({
      id: `rule-${Date.now()}`,
      kind: "guide",
      stage: childStage,
      rigid_rule: r,
      rigid_words: detectedRigidWords,
      exception_clause: exceptionText.trim(),
      flexible_guide: effectiveGuidePreview,
      savedAt: isoNow,
      saved_at: isoNow,
    });
    setRigidityLevel(15);
    prevRigidityRef.current = 15;
    setGuideStamped(true);
    onCompleteStep("l1", "rule_guide_loosen");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.55, y: 0.5 } });
    }
    setRuleStatusMsg("已落印保存这条灵活指南，随时可在「沉淀」贴纸墙按类翻看或整页复制。");
  }

  function handleToggleStripConviction() {
    setErrorStripped((prev) => {
      const next = !prev;
      if (next && !isQuietLocked) {
        particleRef.current?.trigger({ kind: "mist-clear", origin: { x: 0.52, y: 0.58 } });
      }
      return next;
    });
  }

  function handleSaveErrorLayers() {
    const f = errorFact.trim();
    if (!f) {
      setRuleStatusMsg("先在第一层抽屉用一句平实的话写下刚才客观发生的小事。");
      setOpenDrawerIdx(0);
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendRuleRewrite({
      id: `err-${Date.now()}`,
      kind: "error",
      stage: childStage,
      fact: f,
      loads: [...errorLoads],
      self_conviction: errorConviction.trim(),
      stripped: errorStripped,
      next_step: combinedNextStep,
      child_accepted: errorChildAccepted.trim(),
      summary: errorSummary.reframedSentence,
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onCompleteStep("l1", "rule_error_layers");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.65 } });
    }
    setRuleStatusMsg("已保存失误三层拆解，把事情、能力与整个人分开后心里会松一点。");
  }

  function handleAddFatigueException(clauseText: string) {
    const clean = clauseText.trim();
    if (!clean) {
      setRuleStatusMsg("先挑一条或写一条今天电量低时的弹性例外条款。");
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendRuleRewrite({
      id: `exc-${Date.now()}`,
      kind: "exception",
      stage: childStage,
      scene: activeExceptionScene,
      exception_clause: clean,
      savedAt: isoNow,
      saved_at: isoNow,
    });
    setExceptionStamped(true);
    onCompleteStep("l2", "rule_exception_seal");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.42 } });
    }
    setCustomExceptionInput("");
    setRuleStatusMsg(`已落印「弹性例外」并收入「${activeExceptionScene}」低电量条款库。`);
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

        <div className="cp-pills" role="tablist" aria-label="切换规则松动或失误三层拆解">
          <button
            type="button"
            role="tab"
            aria-selected={ruleSubMode === "guide"}
            className={`cp-pill${ruleSubMode === "guide" ? " is-active" : ""}`}
            onClick={() => onChangeRuleSubMode("guide")}
          >
            「必须」改为灵活指南
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={ruleSubMode === "error"}
            className={`cp-pill${ruleSubMode === "error" ? " is-active" : ""}`}
            onClick={() => onChangeRuleSubMode("error")}
          >
            失误三层拆解
          </button>
        </div>

        {ruleSubMode === "guide" ? (
          <div className="cp-stack">
            {/* Tactile Centerpiece: 物理松紧拉杆 */}
            <div
              className={`s17-w610-loosen-stage${
                rigidityLevel <= 35 ? " is-soft" : rigidityLevel >= 70 ? " is-rigid" : " is-mid"
              }`}
              style={{ borderRadius: `${softRadiusPx}px` }}
            >
              <div className="cp-row-between">
                <div className="s17-w610-loosen-heading">
                  <span className="s17-w610-kicker">物理松紧拉杆</span>
                  <span
                    className={`s17-w610-tension-badge cp-tabular${
                      rigidityLevel <= 35 ? " is-soft" : rigidityLevel >= 70 ? " is-rigid" : ""
                    }`}
                  >
                    {loosenBandLabel} {rigidityLevel}%
                  </span>
                </div>
                <InkStampSeal
                  label={rigidityLevel <= 35 ? "已松动" : "偏绷紧"}
                  stamped={guideStamped || rigidityLevel <= 35}
                  tone={rigidityLevel <= 35 ? "celadon" : "ink"}
                  size="sm"
                  quietSafetyMode={quietSafetyMode}
                  currentTension={currentTension}
                />
              </div>

              <div
                className="s17-w610-loosen-paper"
                style={{ borderRadius: `${Math.max(6, softRadiusPx - 4)}px` }}
                aria-live="polite"
              >
                <span className="cp-help">
                  {rigidityLevel >= 70
                    ? "当前还卡在硬邦邦的死规条"
                    : rigidityLevel >= 36
                      ? "正在拿掉绝对词、给疲惫留一条门缝"
                      : "已松动为有余地的灵活指南"}
                </span>
                <p className="cp-quote-serif s17-w610-loosen-quote">“{liveStageText}”</p>
              </div>

              <div className="s17-w610-slider-wrap">
                <div className="cp-row-between s17-w610-slider-ends">
                  <span className="cp-help">0% 弹性「指南」</span>
                  <span className="cp-help">100% 刚性「必须」</span>
                </div>
                <input
                  id="rule-rigidity-lever"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={rigidityLevel}
                  className="cp-range s17-w610-loosen-range"
                  aria-label="拖动物理松紧拉杆：向左滑向弹性指南，向右为刚性必须"
                  aria-valuetext={`${loosenBandLabel}，紧绷度 ${rigidityLevel}%`}
                  onChange={(e) => handleChangeRigidity(Number(e.target.value))}
                />
                <div className="cp-pills" role="group" aria-label="快捷切换拉杆档位">
                  {[
                    { label: "100% 刚性「必须」", val: 100 },
                    { label: "50% 留条门缝", val: 50 },
                    { label: "15% 弹性「指南」", val: 15 },
                  ].map((stop) => (
                    <button
                      key={stop.val}
                      type="button"
                      className={`cp-pill${
                        Math.abs(rigidityLevel - stop.val) <= 10 ? " is-active" : ""
                      }`}
                      onClick={() => handleChangeRigidity(stop.val)}
                    >
                      {stop.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="cp-ws-section-flat">
              <label className="cp-label" htmlFor="rule-rigid-input">
                第一步：写下或点选一条平时把你勒得很紧的死规条
              </label>
              <div className="cp-pills" role="group" aria-label="常见死规条参考">
                {rulePresets.rigidRules.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`cp-pill${rigidText === preset ? " is-active" : ""}`}
                    onClick={() => {
                      setRigidText(preset);
                      setRuleEditedManual(true);
                      setCustomGuideText("");
                      setGuideStamped(false);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <textarea
                id="rule-rigid-input"
                className="cp-textarea cp-phrase-composer-textarea"
                value={rigidText}
                onChange={(e) => {
                  setRigidText(e.target.value);
                  setRuleEditedManual(true);
                  setGuideStamped(false);
                }}
                placeholder="例如：每天作业必须盯到全对工整，一点错都不能留。"
              />
              {detectedRigidWords.length > 0 ? (
                <div className="cp-ws-rigid-words" aria-live="polite">
                  <span className="cp-help">识别到高压绝对词：</span>
                  {detectedRigidWords.map((word) => (
                    <span key={word} className="cp-ws-warm-chip">
                      {word}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="cp-ws-section-flat">
              <label className="cp-label" htmlFor="rule-exception-input">
                第二步：留住好初衷，补一条疲惫或突发忙乱时的例外条款
              </label>
              <div className="cp-pills" role="group" aria-label="疲惫例外条款参考">
                {rulePresets.exceptionClauses.map((clause) => (
                  <button
                    key={clause}
                    type="button"
                    className={`cp-pill${exceptionText === clause ? " is-active" : ""}`}
                    onClick={() => {
                      setExceptionText(clause);
                      setRuleEditedManual(true);
                      setCustomGuideText("");
                      setGuideStamped(false);
                    }}
                  >
                    {clause}
                  </button>
                ))}
              </div>
              <input
                id="rule-exception-input"
                type="text"
                className="cp-input"
                value={exceptionText}
                onChange={(e) => {
                  setExceptionText(e.target.value);
                  setRuleEditedManual(true);
                  setGuideStamped(false);
                }}
                placeholder="例如：下班超 8 点或头疼时，允许留一两道明早再看"
              />
            </div>

            <div className="cp-ws-quote-preview">
              <label className="cp-label" htmlFor="rule-guide-preview">
                松动后的灵活指南（可直接微调）
              </label>
              <textarea
                id="rule-guide-preview"
                className="cp-textarea cp-phrase-composer-textarea"
                value={effectiveGuidePreview}
                onChange={(e) => {
                  setCustomGuideText(e.target.value);
                  setGuideStamped(false);
                }}
              />
            </div>

            <div className="cp-exp-boundary-note" role="note">
              <strong>安全与基本照护红线</strong>
              <p className="cp-experiment-boundary-copy">{RULE_SAFETY_RED_LINE}</p>
            </div>

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleSaveRuleGuide}
              >
                落印保存这条灵活指南
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => onSwitchTier("l2")}
              >
                去「深化」转盘补疲惫例外 →
              </button>
            </div>
            {ruleStatusMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {ruleStatusMsg}
              </p>
            ) : null}
          </div>
        ) : (
          /* Tactile Centerpiece: 三层抽屉失误拆解 */
          <div className="cp-stack">
            <div className="cp-row-between">
              <span className="cp-help">逐层拉开三格宣纸抽屉，把具体行为和人本身清楚分开</span>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                aria-pressed={expandAllDrawers}
                onClick={() => setExpandAllDrawers((prev) => !prev)}
              >
                {expandAllDrawers ? "改为逐层展开" : "同时展开三层"}
              </button>
            </div>

            <div className="s17-w610-drawer-stack">
              {/* Layer 1 Drawer: 这一次的事 */}
              <div
                className={`s17-w610-drawer-tier${
                  expandAllDrawers || openDrawerIdx === 0 ? " is-open" : ""
                }`}
              >
                <button
                  type="button"
                  className="s17-w610-drawer-head"
                  aria-expanded={expandAllDrawers || openDrawerIdx === 0}
                  onClick={() => {
                    setExpandAllDrawers(false);
                    setOpenDrawerIdx(0);
                  }}
                >
                  <span className="s17-w610-drawer-index cp-tabular">01</span>
                  <div className="s17-w610-drawer-meta">
                    <strong>这一次的事</strong>
                    <span className="cp-help">
                      {errorFact.trim()
                        ? errorFact.trim()
                        : "只写客观发生的一件小事与当时身上的负荷"}
                    </span>
                  </div>
                  <span className="s17-w610-drawer-pull" aria-hidden="true">
                    {expandAllDrawers || openDrawerIdx === 0 ? "已拉开" : "拉开"}
                  </span>
                </button>
                {expandAllDrawers || openDrawerIdx === 0 ? (
                  <div className="s17-w610-drawer-body cp-stack-sm">
                    <label className="cp-label" htmlFor="err-fact-input">
                      客观发生的小事（只写事实，不贴标签）
                    </label>
                    <input
                      id="err-fact-input"
                      type="text"
                      className="cp-input"
                      value={errorFact}
                      onChange={(e) => setErrorFact(e.target.value)}
                      placeholder="例如：今晚九点半催写作业没忍住提高了声音"
                    />
                    <span className="cp-help">当时身上正顶着的现实负荷（可多选）</span>
                    <div className="cp-pills" role="group" aria-label="当时现实负荷">
                      {ERROR_LOAD_OPTIONS.map((load) => {
                        const active = errorLoads.includes(load);
                        return (
                          <button
                            key={load}
                            type="button"
                            className={`cp-pill${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() =>
                              setErrorLoads((prev) =>
                                prev.includes(load)
                                  ? prev.filter((x) => x !== load)
                                  : [...prev, load],
                              )
                            }
                          >
                            {load}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Layer 2 Drawer: 还在练的能力 */}
              <div
                className={`s17-w610-drawer-tier${
                  expandAllDrawers || openDrawerIdx === 1 ? " is-open" : ""
                }`}
              >
                <button
                  type="button"
                  className="s17-w610-drawer-head"
                  aria-expanded={expandAllDrawers || openDrawerIdx === 1}
                  onClick={() => {
                    setExpandAllDrawers(false);
                    setOpenDrawerIdx(1);
                  }}
                >
                  <span className="s17-w610-drawer-index cp-tabular">02</span>
                  <div className="s17-w610-drawer-meta">
                    <strong>还在练的能力</strong>
                    <span className="cp-help">
                      {combinedNextStep
                        ? combinedNextStep
                        : "卡住的地方只是仍在练习的技能，而非品格缺点"}
                    </span>
                  </div>
                  <span className="s17-w610-drawer-pull" aria-hidden="true">
                    {expandAllDrawers || openDrawerIdx === 1 ? "已拉开" : "拉开"}
                  </span>
                </button>
                {expandAllDrawers || openDrawerIdx === 1 ? (
                  <div className="s17-w610-drawer-body cp-stack-sm">
                    <label className="cp-label" htmlFor="err-skill-input">
                      孩子或我自己正在练习的一项具体能力（可选）
                    </label>
                    <input
                      id="err-skill-input"
                      type="text"
                      className="cp-input"
                      value={errorSkillNote}
                      onChange={(e) => setErrorSkillNote(e.target.value)}
                      placeholder="例如：孩子还在练拆分难题的步骤，我在练累的时候先停三秒"
                    />
                    <label className="cp-label" htmlFor="err-next-step">
                      轻补救一小步（可选）
                    </label>
                    <input
                      id="err-next-step"
                      type="text"
                      className="cp-input"
                      value={errorNextStep}
                      onChange={(e) => setErrorNextStep(e.target.value)}
                      placeholder="例如：明天早上跟孩子温和补一句"
                    />
                  </div>
                ) : null}
              </div>

              {/* Layer 3 Drawer: 孩子的整个人 */}
              <div
                className={`s17-w610-drawer-tier${
                  expandAllDrawers || openDrawerIdx === 2 ? " is-open" : ""
                }`}
              >
                <button
                  type="button"
                  className="s17-w610-drawer-head"
                  aria-expanded={expandAllDrawers || openDrawerIdx === 2}
                  onClick={() => {
                    setExpandAllDrawers(false);
                    setOpenDrawerIdx(2);
                  }}
                >
                  <span className="s17-w610-drawer-index cp-tabular">03</span>
                  <div className="s17-w610-drawer-meta">
                    <strong>孩子的整个人（与用心陪伴的自己）</strong>
                    <span className="cp-help">
                      {errorStripped ? "已划掉多余定罪，护住安稳连接" : "把多余的定罪句从人本身剥离出去"}
                    </span>
                  </div>
                  <span className="s17-w610-drawer-pull" aria-hidden="true">
                    {expandAllDrawers || openDrawerIdx === 2 ? "已拉开" : "拉开"}
                  </span>
                </button>
                {expandAllDrawers || openDrawerIdx === 2 ? (
                  <div className="s17-w610-drawer-body cp-stack-sm">
                    <div className="cp-row-between">
                      <label className="cp-label" htmlFor="err-conviction-input">
                        大脑自动附加上去的多余定罪
                      </label>
                      <button
                        type="button"
                        className={`cp-btn cp-btn-sm ${
                          errorStripped ? "cp-btn-tonal" : "cp-btn-outline"
                        }`}
                        aria-pressed={errorStripped}
                        onClick={handleToggleStripConviction}
                      >
                        {errorStripped ? "已划掉多余定罪" : "划掉多余定罪"}
                      </button>
                    </div>
                    <input
                      id="err-conviction-input"
                      type="text"
                      className={`cp-input${errorStripped ? " cp-ws-strike-input" : ""}`}
                      value={errorConviction}
                      onChange={(e) => setErrorConviction(e.target.value)}
                    />
                    <span className="cp-help">留住安稳接纳提醒</span>
                    <div className="cp-pills" role="group" aria-label="接纳提醒">
                      {ERROR_CHILD_ACCEPTED_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`cp-pill${errorChildAccepted === preset ? " is-active" : ""}`}
                          onClick={() => setErrorChildAccepted(preset)}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {errorSummary.reframedSentence ? (
              <div className="cp-ws-quote-preview">
                <div className="cp-row-between">
                  <span className="cp-help">拆解后的平实视角</span>
                  <InkStampSeal
                    label={errorStripped ? "已去定罪" : "事实分层"}
                    tone="celadon"
                    size="sm"
                    quietSafetyMode={quietSafetyMode}
                    currentTension={currentTension}
                  />
                </div>
                <p className="cp-quote-serif">{errorSummary.reframedSentence}</p>
                {errorChildAccepted ? <p className="cp-help">{errorChildAccepted}</p> : null}
              </div>
            ) : null}

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleSaveErrorLayers}
              >
                保存这次失误三层拆解
              </button>
            </div>
            {ruleStatusMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {ruleStatusMsg}
              </p>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  // ==================== TIER L2: 4 情境疲惫例外转盘 ====================
  if (tier === "l2") {
    const activeSector =
      WHEEL_SECTORS.find((s) => s.scene === activeExceptionScene) || WHEEL_SECTORS[0];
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

        <div className="s17-w610-wheel-stage">
          <div className="cp-row-between">
            <div>
              <span className="cp-label">四情境疲惫例外转盘</span>
              <p className="cp-help">转动或点选扇区，为今天电量低的时刻提前立好合规弹性条款</p>
            </div>
            <InkStampSeal
              label="弹性例外"
              sublabel={`已收 ${fatigueLibrary.customCount} 条`}
              stamped={exceptionStamped || fatigueLibrary.customCount > 0}
              tone="vermilion"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>

          <div className="s17-w610-wheel-layout">
            <svg
              viewBox="0 0 220 220"
              className="s17-w610-wheel-svg"
              role="group"
              aria-label="四情境疲惫例外转盘"
            >
              {WHEEL_SECTORS.map((sector) => {
                const active = sector.scene === activeExceptionScene;
                return (
                  <g
                    key={sector.scene}
                    className={`s17-w610-wheel-sector${active ? " is-active" : ""}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${sector.scene}情境：${sector.shortHint}`}
                    aria-pressed={active}
                    onClick={() => {
                      setActiveExceptionScene(sector.scene);
                      setExceptionStamped(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setActiveExceptionScene(sector.scene);
                        setExceptionStamped(false);
                      }
                    }}
                  >
                    <path
                      d={sector.pathD}
                      fill={active ? "var(--cp-teal-soft)" : "var(--cp-surface)"}
                      stroke={active ? "var(--cp-primary)" : "var(--cp-line)"}
                      strokeWidth={active ? "2" : "1.4"}
                    />
                    <text
                      x={sector.labelX}
                      y={sector.labelY}
                      textAnchor="middle"
                      className={`s17-w610-wheel-label${active ? " is-active" : ""}`}
                    >
                      {sector.scene}
                    </text>
                  </g>
                );
              })}

              {/* Center tactile pointer hub */}
              <g
                className="s17-w610-wheel-needle"
                style={
                  isQuietLocked
                    ? undefined
                    : { transform: `rotate(${activeSector.angleDeg}deg)` }
                }
              >
                <line
                  x1="110"
                  y1="110"
                  x2="110"
                  y2="74"
                  stroke="var(--cp-primary)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </g>
              <circle
                cx="110"
                cy="110"
                r="26"
                fill="var(--cp-warm-bg)"
                stroke="var(--cp-warm-line)"
                strokeWidth="1.5"
              />
              <text x="110" y="108" textAnchor="middle" className="s17-w610-wheel-hub-main">
                {activeSector.scene}
              </text>
              <text x="110" y="121" textAnchor="middle" className="s17-w610-wheel-hub-sub">
                低电量
              </text>
            </svg>

            <div className="s17-w610-wheel-side cp-stack-sm">
              <div className="cp-pills" role="tablist" aria-label="切换疲惫例外情境">
                {RULE_EXCEPTION_SCENES.map((scene) => (
                  <button
                    key={scene}
                    type="button"
                    role="tab"
                    aria-selected={activeExceptionScene === scene}
                    className={`cp-pill${activeExceptionScene === scene ? " is-active" : ""}`}
                    onClick={() => {
                      setActiveExceptionScene(scene);
                      setExceptionStamped(false);
                    }}
                  >
                    {scene}
                  </button>
                ))}
              </div>
              <p className="cp-help">
                当前情境：{activeSector.scene}（{activeSector.shortHint}）
              </p>

              <div className="cp-ws-flat-list">
                {fatigueLibrary.items.map((item) => (
                  <div key={item.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <span className="cp-ws-soft-tag">
                        {item.isCustom ? `已落印（${item.savedAt}）` : `${item.scene}预设参考`}
                      </span>
                      {!item.isCustom ? (
                        <button
                          type="button"
                          className="cp-topic-inline-action"
                          onClick={() => handleAddFatigueException(item.text)}
                        >
                          落印收入
                        </button>
                      ) : null}
                    </div>
                    <p className="cp-topic-snapshot-note">{item.text}</p>
                  </div>
                ))}
              </div>

              <div className="cp-row cp-row-tight">
                <input
                  type="text"
                  className="cp-input"
                  value={customExceptionInput}
                  onChange={(e) => setCustomExceptionInput(e.target.value)}
                  placeholder={`自写一条「${activeExceptionScene}」今天电量低时的弹性条款`}
                  aria-label="自写疲惫例外条款"
                />
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => handleAddFatigueException(customExceptionInput)}
                >
                  落印加入
                </button>
              </div>
              {ruleStatusMsg ? (
                <p className="cp-ws-inline-notice" role="status">
                  {ruleStatusMsg}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="cp-exp-boundary-note" role="note">
          <strong>安全与基本照护红线（不可豁免）</strong>
          <p className="cp-experiment-boundary-copy">{RULE_SAFETY_RED_LINE}</p>
        </div>
      </div>
    );
  }

  // ==================== TIER L3: 弹性家规手账贴纸墙 ====================
  const wallFilters: Array<{ key: WallCategoryFilter; label: string }> = [
    { key: "all", label: "全部贴纸" },
    { key: "guide", label: `弹性指南 (${familyGuideBook.guideCount})` },
    ...RULE_EXCEPTION_SCENES.map((scene) => ({ key: scene, label: `${scene}例外` })),
    ...(errorRecords.length > 0
      ? [{ key: "error" as WallCategoryFilter, label: `失误拆解 (${errorRecords.length})` }]
      : []),
  ];

  const visibleGuides =
    wallFilter === "all" || wallFilter === "guide" ? familyGuideBook.guides : [];
  const visibleExceptions =
    wallFilter === "all"
      ? familyGuideBook.exceptions
      : RULE_EXCEPTION_SCENES.includes(wallFilter)
        ? familyGuideBook.exceptions.filter((ex) => ex.scene === wallFilter)
        : [];
  const visibleErrors =
    wallFilter === "all" || wallFilter === "error" ? errorRecords : [];

  const totalStickerCount =
    familyGuideBook.guideCount + familyGuideBook.exceptionCount + errorRecords.length;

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
          <div className="s17-w610-loosen-heading">
            <span className="cp-label">我的弹性家规手账贴纸墙</span>
            <InkStampSeal
              label={`已松动 ${familyGuideBook.guideCount + familyGuideBook.exceptionCount} 条`}
              stamped={familyGuideBook.guideCount + familyGuideBook.exceptionCount > 0}
              tone="celadon"
              size="sm"
              quietSafetyMode={quietSafetyMode}
              currentTension={currentTension}
            />
          </div>
          {familyGuideBook.copyText ? (
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => {
                onCopyText("family-guide-book", familyGuideBook.copyText);
                onCompleteStep("l3", "rule_book_copy");
                if (!isQuietLocked) {
                  particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.75, y: 0.2 } });
                }
              }}
            >
              {copiedKey === "family-guide-book" ? "已复制整页家规" : "一键复制我的弹性家规"}
            </button>
          ) : null}
        </div>

        {copiedKey === "family-guide-book" ? (
          <p className="cp-ws-inline-notice" role="status">
            整页弹性家规与安全红线已复制，可直接贴到家庭备忘录。
          </p>
        ) : null}

        {totalStickerCount === 0 ? (
          <div className="cp-stack-sm">
            <p className="cp-help">
              先在「入门」松动一条灵活指南，或在「深化」转盘收进一条疲惫例外条款，这里会自动拼成可筛选复制的手账贴纸墙。
            </p>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => onSwitchTier("l1")}
              >
                回「入门」写第一条灵活指南
              </button>
            </div>
          </div>
        ) : (
          <div className="cp-stack-sm">
            <div className="cp-pills" role="group" aria-label="按类别筛选弹性家规贴纸">
              {wallFilters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={`cp-pill${wallFilter === f.key ? " is-active" : ""}`}
                  aria-pressed={wallFilter === f.key}
                  onClick={() => setWallFilter(f.key)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {visibleGuides.length === 0 &&
            visibleExceptions.length === 0 &&
            visibleErrors.length === 0 ? (
              <p className="cp-help">这一分类下暂时还没有贴纸，可以切到「全部贴纸」或去「深化」补充一条。</p>
            ) : (
              <div className="s17-w610-sticker-grid">
                {visibleGuides.map((g, idx) => {
                  const copyId = `rule-guide-tile-${g.id}`;
                  return (
                    <article key={g.id} className="s17-w610-sticker-card is-guide">
                      <div className="cp-row-between">
                        <span className="cp-ws-soft-tag">弹性指南 {idx + 1}</span>
                        <div className="cp-topic-tonight-actions">
                          <span className="cp-help cp-tabular">{g.savedAt}</span>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => {
                              onCopyText(copyId, g.flexibleGuide);
                              onCompleteStep("l3", "rule_book_copy");
                            }}
                          >
                            {copiedKey === copyId ? "已复制" : "复制"}
                          </button>
                        </div>
                      </div>
                      {g.rigidRule ? (
                        <p className="cp-help s17-w610-sticker-origin">原死规条：{g.rigidRule}</p>
                      ) : null}
                      <p className="cp-quote-serif s17-w610-sticker-body">{g.flexibleGuide}</p>
                    </article>
                  );
                })}

                {visibleExceptions.map((ex) => {
                  const copyId = `rule-exc-tile-${ex.id}`;
                  return (
                    <article key={ex.id} className="s17-w610-sticker-card is-exception">
                      <div className="cp-row-between">
                        <span className="cp-ws-warm-chip">{ex.scene}疲惫例外</span>
                        <div className="cp-topic-tonight-actions">
                          <span className="cp-help cp-tabular">{ex.savedAt}</span>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => {
                              onCopyText(copyId, `${ex.scene}疲惫例外：${ex.text}`);
                              onCompleteStep("l3", "rule_book_copy");
                            }}
                          >
                            {copiedKey === copyId ? "已复制" : "复制"}
                          </button>
                        </div>
                      </div>
                      <p className="cp-quote-serif s17-w610-sticker-body">{ex.text}</p>
                    </article>
                  );
                })}

                {visibleErrors.map((err) => {
                  const copyId = `rule-err-tile-${err.id}`;
                  return (
                    <article key={err.id} className="s17-w610-sticker-card is-error">
                      <div className="cp-row-between">
                        <span className="cp-ws-soft-tag">失误三层拆解</span>
                        <div className="cp-topic-tonight-actions">
                          <span className="cp-help cp-tabular">{err.savedAt}</span>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => onCopyText(copyId, err.summary)}
                          >
                            {copiedKey === copyId ? "已复制" : "复制"}
                          </button>
                        </div>
                      </div>
                      <p className="cp-topic-snapshot-note">{err.summary}</p>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="cp-exp-boundary-note" role="note">
          <strong>安全与基本照护红线（始终置底提醒）</strong>
          <p className="cp-experiment-boundary-copy">{RULE_SAFETY_RED_LINE}</p>
        </div>
      </div>
    </div>
  );
}
