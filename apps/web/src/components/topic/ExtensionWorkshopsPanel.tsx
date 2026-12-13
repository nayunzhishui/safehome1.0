// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 扩展 5 大循证工坊（6 规则松动 / 7 合上今天 / 8 断比较 / 9 放手分工 / 10 温和修复）三阶互动面板。
// 严格落实安全守卫：睡前全程米纸暖亮零深色夜景、刷群 >=8 着陆锁、放手家暴胁迫硬排除开关、修复 <=7 强制降温守卫。

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../router";
import { triggerQuickCardModal } from "../CompanionShell";
import {
  nowIsoStamp,
  type BedtimeClosureRecord,
  type IfThenAnchorRecord,
  type PreventionNoteRecord,
  type RepairRecord,
  type RuleRewriteRecord,
} from "./perfectionismCloudSync";
import {
  BEDTIME_DRAWER_TIMES,
  BEDTIME_STEADY_PRESETS,
  BEDTIME_WORRY_PRESETS,
  buildBedtimeClosureSlip,
  buildCompareBoundaryAnchor,
  buildErrorThreeLayersSummary,
  buildFatigueExceptionLibrary,
  buildFlexibleFamilyGuideBook,
  buildFlexibleGuidePreview,
  buildHandoffBookSummary,
  buildHandoffNonBlamePhrase,
  buildMorningDrawerReviewList,
  buildRepairHistoryView,
  buildRepairThreeStepPhrase,
  buildSteadyThingsWall,
  canProceedHandoff,
  COMPARE_BOUNDARY_PRESETS,
  COMPARE_NEXT_STEP_PRESETS,
  COMPARE_NOISE_LAYERS,
  COMPARE_REALITY_CHECK_PRESETS,
  COMPARE_TRIGGER_SOURCES,
  detectRigidWords,
  DK09_OFFICIAL_HOTLINES,
  ERROR_CHILD_ACCEPTED_PRESETS,
  ERROR_LOAD_OPTIONS,
  evaluateRepairCoolingGuard,
  getFullWorkshopMeta,
  getHandoffCandidatesForStage,
  getRepairTemplateForStage,
  getRuleWorkshopPresets,
  HANDOFF_ALLOW_DIFF_PRESETS,
  HANDOFF_BOTTOM_LINE_PRESETS,
  HANDOFF_EMERGENCY_URL,
  HANDOFF_REST_PRESETS,
  HANDOFF_REVIEW_STATUSES,
  HANDOFF_SOLO_DEFER_OPTIONS,
  HANDOFF_SOLO_FALLBACK_LABEL,
  MORNING_REVIEW_STATUSES,
  REPAIR_BOUNDARY_REMINDERS,
  REPAIR_TEMP_PRESETS,
  REPAIR_WARMTH_TAGS,
  RULE_EXCEPTION_SCENES,
  RULE_SAFETY_RED_LINE,
  summarizeComparisonDrop,
  type ChildStageId,
  type ExtensionWorkshopKey,
  type FullWorkshopKey,
  type RuleSubMode,
  type WorkshopTierKey,
} from "./workshopSeriesData";

export interface ExtensionWorkshopsPanelProps {
  workshop: ExtensionWorkshopKey;
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  disableEffects: boolean;
  tierBar: React.ReactNode;
  guideTrigger: React.ReactNode;
  guideDrawer: React.ReactNode;
  onSwitchWorkshop: (next: FullWorkshopKey) => void;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onRecordMastery: (workshopKey: ExtensionWorkshopKey, tierKey: WorkshopTierKey) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSaveTonightPhrase: (phrase: string) => void;
  // Rule state
  ruleSubMode: RuleSubMode;
  onChangeRuleSubMode: (mode: RuleSubMode) => void;
  ruleRewrites: RuleRewriteRecord[];
  onAppendRuleRewrite: (record: RuleRewriteRecord) => void;
  // Bedtime state
  bedtimeClosures: BedtimeClosureRecord[];
  onAppendBedtimeClosure: (record: BedtimeClosureRecord) => void;
  onUpdateBedtimeClosure: (id: string, patch: Partial<BedtimeClosureRecord>) => void;
  // Compare & Handoff shared preventionNotes + controlled safety/temp
  compareTemp: number;
  onChangeCompareTemp: (value: number) => void;
  handoffSafetyConfirmed: boolean;
  onChangeHandoffSafetyConfirmed: (value: boolean) => void;
  preventionNotes: PreventionNoteRecord[];
  onAppendPreventionNote: (record: PreventionNoteRecord) => void;
  onUpdatePreventionNote: (id: string, patch: Partial<PreventionNoteRecord>) => void;
  // Repair state
  repairTemp: number | null;
  onChangeRepairTemp: (value: number | null) => void;
  repairRecords: RepairRecord[];
  onAppendRepairRecord: (record: RepairRecord) => void;
  onUpdateRepairRecord: (id: string, patch: Partial<RepairRecord>) => void;
  // Shared if_then_anchors
  ifThenAnchors: IfThenAnchorRecord[];
  onAppendIfThenAnchor: (anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string }) => void;
}

const SCORE_SCALE_0_TO_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export function ExtensionWorkshopsPanel(props: ExtensionWorkshopsPanelProps) {
  const {
    workshop,
    tier,
    childStage,
    disableEffects,
    tierBar,
    guideTrigger,
    guideDrawer,
    onSwitchWorkshop,
    onSwitchTier,
    onRecordMastery,
    onCopyText,
    copiedKey,
    onSaveTonightPhrase,
    ruleSubMode,
    onChangeRuleSubMode,
    ruleRewrites,
    onAppendRuleRewrite,
    bedtimeClosures,
    onAppendBedtimeClosure,
    onUpdateBedtimeClosure,
    compareTemp,
    onChangeCompareTemp,
    handoffSafetyConfirmed,
    onChangeHandoffSafetyConfirmed,
    preventionNotes,
    onAppendPreventionNote,
    onUpdatePreventionNote,
    repairTemp,
    onChangeRepairTemp,
    repairRecords,
    onAppendRepairRecord,
    onUpdateRepairRecord,
    ifThenAnchors,
    onAppendIfThenAnchor,
  } = props;

  const meta = getFullWorkshopMeta(workshop);

  // ==================== Workshop 6: Rule ====================
  const rulePresets = useMemo(() => getRuleWorkshopPresets(childStage), [childStage]);
  const [rigidText, setRigidText] = useState<string>(() => rulePresets.rigidRules[0] || "");
  const [exceptionText, setExceptionText] = useState<string>(() => rulePresets.exceptionClauses[0] || "");
  const [ruleEditedManual, setRuleEditedManual] = useState<boolean>(false);
  const [customGuideText, setCustomGuideText] = useState<string>("");
  const [errorFact, setErrorFact] = useState<string>("");
  const [errorLoads, setErrorLoads] = useState<string[]>([]);
  const [errorConviction, setErrorConviction] = useState<string>("我这个家长怎么连这点小事都处理不好");
  const [errorStripped, setErrorStripped] = useState<boolean>(false);
  const [errorChildAccepted, setErrorChildAccepted] = useState<string>(ERROR_CHILD_ACCEPTED_PRESETS[0]);
  const [errorNextStep, setErrorNextStep] = useState<string>("");
  const [activeExceptionScene, setActiveExceptionScene] = useState<string>(RULE_EXCEPTION_SCENES[0]);
  const [customExceptionInput, setCustomExceptionInput] = useState<string>("");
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
  const errorSummary = useMemo(
    () =>
      buildErrorThreeLayersSummary({
        fact: errorFact,
        loads: errorLoads,
        selfConviction: errorConviction,
        stripped: errorStripped,
        nextStep: errorNextStep,
      }),
    [errorFact, errorLoads, errorConviction, errorStripped, errorNextStep],
  );
  const fatigueLibrary = useMemo(
    () => buildFatigueExceptionLibrary(ruleRewrites, activeExceptionScene),
    [ruleRewrites, activeExceptionScene],
  );
  const familyGuideBook = useMemo(() => buildFlexibleFamilyGuideBook(ruleRewrites), [ruleRewrites]);

  // ==================== Workshop 7: Bedtime ====================
  const [bedWorry, setBedWorry] = useState<string>(BEDTIME_WORRY_PRESETS[0]);
  const [bedSteady, setBedSteady] = useState<string>(BEDTIME_STEADY_PRESETS[0]);
  const [bedDrawerPut, setBedDrawerPut] = useState<boolean>(true);
  const [bedDrawerTime, setBedDrawerTime] = useState<string>(BEDTIME_DRAWER_TIMES[0]);
  const [bedBreathRunning, setBedBreathRunning] = useState<boolean>(false);
  const [bedBreathLeft, setBedBreathLeft] = useState<number>(30);
  const [bedStatusMsg, setBedStatusMsg] = useState<string>("");
  const bedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!bedBreathRunning || disableEffects) {
      if (bedTimerRef.current !== null) {
        window.clearInterval(bedTimerRef.current);
        bedTimerRef.current = null;
      }
      if (disableEffects && bedBreathRunning) setBedBreathRunning(false);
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
  }, [bedBreathRunning, disableEffects]);

  useEffect(() => {
    if (bedBreathRunning && bedBreathLeft === 0) setBedBreathRunning(false);
  }, [bedBreathRunning, bedBreathLeft]);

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

  // ==================== Workshop 8: Compare ====================
  const [compareTrigger, setCompareTrigger] = useState<string>(COMPARE_TRIGGER_SOURCES[0]);
  const [compareReality, setCompareReality] = useState<string>(COMPARE_REALITY_CHECK_PRESETS[0]);
  const [compareNextStep, setCompareNextStep] = useState<string>(COMPARE_NEXT_STEP_PRESETS[0]);
  const [compareTimerRunning, setCompareTimerRunning] = useState<boolean>(false);
  const [compareSecondsLeft, setCompareSecondsLeft] = useState<number>(60);
  const [compareSkippedBreath, setCompareSkippedBreath] = useState<boolean>(false);
  const [compareGroundRunning, setCompareGroundRunning] = useState<boolean>(false);
  const [compareGroundLeft, setCompareGroundLeft] = useState<number>(60);
  const [compareSelectedRules, setCompareSelectedRules] = useState<string[]>([
    COMPARE_BOUNDARY_PRESETS[0],
  ]);
  const [compareCustomRule, setCompareCustomRule] = useState<string>("");
  const [compareStatusMsg, setCompareStatusMsg] = useState<string>("");

  useEffect(() => {
    if (!compareTimerRunning || compareTemp >= 8) {
      if (compareTemp >= 8 && compareTimerRunning) setCompareTimerRunning(false);
      return;
    }
    const id = window.setInterval(() => {
      setCompareSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [compareTimerRunning, compareTemp]);

  useEffect(() => {
    if (compareTimerRunning && compareSecondsLeft === 0) setCompareTimerRunning(false);
  }, [compareTimerRunning, compareSecondsLeft]);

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

  // ==================== Workshop 9: Handoff ====================
  const handoffCandidates = useMemo(() => getHandoffCandidatesForStage(childStage), [childStage]);
  const [handoffSoloFallback, setHandoffSoloFallback] = useState<boolean>(false);
  const [handoffTask, setHandoffTask] = useState<string>(() => handoffCandidates[0] || "");
  const [handoffBottomLine, setHandoffBottomLine] = useState<string>(HANDOFF_BOTTOM_LINE_PRESETS[0]);
  const [handoffAllowDiff, setHandoffAllowDiff] = useState<string>(HANDOFF_ALLOW_DIFF_PRESETS[0]);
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
  const handoffPhrase = useMemo(
    () =>
      buildHandoffNonBlamePhrase({
        taskTitle: handoffTask,
        bottomLine: handoffBottomLine,
        allowDiff: handoffAllowDiff,
        restPlan: handoffRestPlan,
        soloFallback: handoffSoloFallback,
      }),
    [handoffTask, handoffBottomLine, handoffAllowDiff, handoffRestPlan, handoffSoloFallback],
  );
  const handoffSummary = useMemo(() => buildHandoffBookSummary(preventionNotes), [preventionNotes]);

  // ==================== Workshop 10: Repair ====================
  const repairGuard = useMemo(() => evaluateRepairCoolingGuard(repairTemp), [repairTemp]);
  const repairStageTpl = useMemo(() => getRepairTemplateForStage(childStage), [childStage]);
  const [repairStep1, setRepairStep1] = useState<string>(() => repairStageTpl.step1Ack);
  const [repairStep2, setRepairStep2] = useState<string>(() => repairStageTpl.step2Separate);
  const [repairStep3, setRepairStep3] = useState<string>(() => repairStageTpl.step3Next);
  const [repairEditedManual, setRepairEditedManual] = useState<boolean>(false);
  const [repairGroundRunning, setRepairGroundRunning] = useState<boolean>(false);
  const [repairGroundLeft, setRepairGroundLeft] = useState<number>(60);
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
  const repairHistory = useMemo(() => buildRepairHistoryView(repairRecords), [repairRecords]);

  // ==================== Handlers ====================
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
    onRecordMastery("rule", "l1");
    setRuleStatusMsg("已保存这条灵活指南，随时可在「沉淀」整页复制。");
  }

  function handleSaveErrorLayers() {
    const f = errorFact.trim();
    if (!f) {
      setRuleStatusMsg("先用一句平实的话写下刚才客观发生的小事。");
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
      next_step: errorNextStep.trim(),
      child_accepted: errorChildAccepted.trim(),
      summary: errorSummary.reframedSentence,
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onRecordMastery("rule", "l1");
    setRuleStatusMsg("已保存失误三层拆解，拿掉多余定罪后心里会松一点。");
  }

  function handleAddFatigueException(clauseText: string) {
    const clean = clauseText.trim();
    if (!clean) {
      setRuleStatusMsg("先写一条疲惫时的例外余地。");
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
    onRecordMastery("rule", "l2");
    setCustomExceptionInput("");
    setRuleStatusMsg(`已加入「${activeExceptionScene}」疲惫例外库。`);
  }

  function handleSaveBedtimeClosure() {
    if (!bedWorry.trim() && !bedSteady.trim()) {
      setBedStatusMsg("写一句今晚打转的小事或今天做稳的小事即可合上今天。");
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendBedtimeClosure({
      id: `bed-${Date.now()}`,
      stage: childStage,
      worry_text: bedWorry.trim(),
      steady_thing: bedSteady.trim(),
      drawer_put: bedDrawerPut,
      drawer_time: bedDrawerTime,
      morning_status: "",
      closing_line: bedtimeSlip.closingLine,
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onRecordMastery("bedtime", "l1");
    setBedStatusMsg("已温和合上今天，明早可以到「深化」轻回看抽屉。");
  }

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
    onRecordMastery("compare", "l1");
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
    onRecordMastery("compare", "l2");
    setCompareCustomRule("");
    setCompareStatusMsg("已将这条看群减噪边界同步写入你的情境锚点。");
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
      bottom_line: handoffSoloFallback ? "今晚非必需家务安心延到明天" : handoffBottomLine.trim(),
      allow_diff: handoffSoloFallback ? "照顾好自己当晚电量优先" : handoffAllowDiff.trim(),
      handoff_phrase: handoffPhrase,
      rest_plan: handoffRestPlan.trim(),
      solo_fallback: handoffSoloFallback,
      review_status: "",
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onRecordMastery("handoff", "l1");
    setHandoffStatusMsg("已单人私密保存这条放手分工小约定，绝不会推送给任何人。");
  }

  function handleSaveRepairRecord() {
    if (!repairGuard.canWrite) return;
    if (!repairFullPhrase) {
      setRepairStatusMsg("请至少填好第一步，再保存这句温和修复话术。");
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
    onRecordMastery("repair", "l1");
    setRepairStatusMsg("已保存这句三步温和修复话术，可到「深化」一键存入今晚试一句。");
  }

  function handleToggleWarmthTag(recordId: string, currentTags: string[], tag: string) {
    const exists = currentTags.includes(tag);
    const nextTags = exists ? currentTags.filter((t) => t !== tag) : [...currentTags, tag];
    onUpdateRepairRecord(recordId, {
      warmth_tags: nextTags,
      updatedAt: nowIsoStamp(),
    });
    if (!exists) onRecordMastery("repair", "l3");
  }

  function handleSaveWarmthNote(recordId: string) {
    const note = String(warmthNoteDrafts[recordId] || "").trim();
    onUpdateRepairRecord(recordId, {
      warmth_note: note,
      updatedAt: nowIsoStamp(),
    });
    onRecordMastery("repair", "l3");
    setRepairStatusMsg("已更新亲子回暖轻记录。");
  }

  return (
    <section
      className={`cp-card cp-stack cp-ws-flat-card${
        workshop === "bedtime" ? " cp-ws-bedtime-light" : ""
      }`}
      aria-label={meta.title}
    >
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">{meta.title}</h3>
          <p className="cp-help">{meta.guideTitle}</p>
        </div>
        <div className="cp-ws-panel-head-actions">{guideTrigger}</div>
      </div>

      {tierBar}
      {guideDrawer}

      {/* ==================== WORKSHOP 6: RULE ==================== */}
      {workshop === "rule" && tier === "l1" && (
        <div className="cp-stack cp-ws-tier-body">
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
                  onChange={(e) => setCustomGuideText(e.target.value)}
                />
              </div>

              <div className="cp-exp-boundary-note" role="note">
                <strong>安全与基本照护红线</strong>
                <p className="cp-experiment-boundary-copy">{RULE_SAFETY_RED_LINE}</p>
              </div>

              <div className="cp-row cp-row-tight">
                <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSaveRuleGuide}>
                  保存这条灵活指南
                </button>
              </div>
              {ruleStatusMsg ? (
                <p className="cp-ws-inline-notice" role="status">
                  {ruleStatusMsg}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="cp-stack">
              <div className="cp-ws-section-flat">
                <label className="cp-label" htmlFor="err-fact-input">
                  第一层：客观发生的小事（只写事实，不带评判）
                </label>
                <input
                  id="err-fact-input"
                  type="text"
                  className="cp-input"
                  value={errorFact}
                  onChange={(e) => setErrorFact(e.target.value)}
                  placeholder="例如：今晚九点半催写作业没忍住提高了声音"
                />
              </div>

              <div className="cp-ws-section-flat">
                <span className="cp-label">第二层：当时身上正顶着的现实负荷（可多选）</span>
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
                            prev.includes(load) ? prev.filter((x) => x !== load) : [...prev, load],
                          )
                        }
                      >
                        {load}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="cp-ws-section-flat">
                <div className="cp-row-between">
                  <label className="cp-label" htmlFor="err-conviction-input">
                    第三层：大脑自动附加上去的自我定罪
                  </label>
                  <button
                    type="button"
                    className={`cp-btn cp-btn-sm ${
                      errorStripped ? "cp-btn-tonal" : "cp-btn-outline"
                    }`}
                    aria-pressed={errorStripped}
                    onClick={() => setErrorStripped((prev) => !prev)}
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
              </div>

              <div className="cp-ws-section-flat">
                <span className="cp-label">留住安稳连接与轻补救一步（可选）</span>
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
                <input
                  type="text"
                  className="cp-input"
                  value={errorNextStep}
                  onChange={(e) => setErrorNextStep(e.target.value)}
                  placeholder="轻补救一小步（例如：明天早上跟孩子温和补一句）"
                  aria-label="轻补救一小步"
                />
              </div>

              {errorSummary.reframedSentence ? (
                <div className="cp-ws-quote-preview">
                  <span className="cp-help">拆解后的平实视角</span>
                  <p className="cp-quote-serif">{errorSummary.reframedSentence}</p>
                </div>
              ) : null}

              <div className="cp-row cp-row-tight">
                <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSaveErrorLayers}>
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
      )}

      {workshop === "rule" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">四场景疲惫例外库（挑一条或自写一条备用）</span>
              <span className="cp-help cp-tabular">已收录 {fatigueLibrary.customCount} 条</span>
            </div>
            <div className="cp-pills" role="tablist" aria-label="选择疲惫例外场景">
              {RULE_EXCEPTION_SCENES.map((scene) => (
                <button
                  key={scene}
                  type="button"
                  role="tab"
                  aria-selected={activeExceptionScene === scene}
                  className={`cp-pill${activeExceptionScene === scene ? " is-active" : ""}`}
                  onClick={() => setActiveExceptionScene(scene)}
                >
                  {scene}
                </button>
              ))}
            </div>

            <div className="cp-ws-flat-list">
              {fatigueLibrary.items.map((item) => (
                <div key={item.id} className="cp-ws-flat-row">
                  <div className="cp-row-between">
                    <span className="cp-ws-soft-tag">
                      {item.isCustom ? `已收录（${item.savedAt}）` : `${item.scene}预设参考`}
                    </span>
                    {!item.isCustom ? (
                      <button
                        type="button"
                        className="cp-topic-inline-action"
                        onClick={() => handleAddFatigueException(item.text)}
                      >
                        收入我的例外库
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
                placeholder={`写一条属于你家的「${activeExceptionScene}」疲惫例外条款`}
              />
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => handleAddFatigueException(customExceptionInput)}
              >
                加入例外库
              </button>
            </div>
            {ruleStatusMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {ruleStatusMsg}
              </p>
            ) : null}
          </div>
        </div>
      )}

      {workshop === "rule" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">我的弹性家规页</span>
              {familyGuideBook.copyText ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => {
                    onCopyText("family-guide-book", familyGuideBook.copyText);
                    onRecordMastery("rule", "l3");
                  }}
                >
                  {copiedKey === "family-guide-book" ? "已复制整页家规" : "一键复制我的弹性家规"}
                </button>
              ) : null}
            </div>

            {familyGuideBook.guides.length === 0 && familyGuideBook.exceptions.length === 0 ? (
              <div className="cp-stack-sm">
                <p className="cp-help">
                  先在「入门」改写一条灵活指南，或在「深化」收进一条疲惫例外条款，这里会自动汇总成可复制的家庭备忘页。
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
              <div className="cp-ws-flat-list">
                {familyGuideBook.guides.map((g, idx) => (
                  <div key={g.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <strong>弹性指南 {idx + 1}</strong>
                      <span className="cp-help cp-tabular">{g.savedAt}</span>
                    </div>
                    {g.rigidRule ? <p className="cp-help">原死规条：{g.rigidRule}</p> : null}
                    <p className="cp-topic-snapshot-note">{g.flexibleGuide}</p>
                  </div>
                ))}
                {familyGuideBook.exceptions.map((ex) => (
                  <div key={ex.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <span className="cp-ws-soft-tag">{ex.scene}疲惫例外</span>
                      <span className="cp-help cp-tabular">{ex.savedAt}</span>
                    </div>
                    <p className="cp-topic-snapshot-note">{ex.text}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="cp-exp-boundary-note" role="note">
              <strong>安全与基本照护红线（始终置底提醒）</strong>
              <p className="cp-experiment-boundary-copy">{RULE_SAFETY_RED_LINE}</p>
            </div>
          </div>
        </div>
      )}

      {/* ==================== WORKSHOP 7: BEDTIME (WARM RICE-PAPER LIGHT ONLY) ==================== */}
      {workshop === "bedtime" && tier === "l1" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <label className="cp-label" htmlFor="bed-worry-input">
              第一步：今晚还在脑子里打转的一件小事，先放进明早抽屉
            </label>
            <div className="cp-pills" role="group" aria-label="今晚打转小事参考">
              {BEDTIME_WORRY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`cp-pill${bedWorry === preset ? " is-active" : ""}`}
                  onClick={() => setBedWorry(preset)}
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
              onChange={(e) => setBedWorry(e.target.value)}
              placeholder="写一件今晚想先放下的小插曲"
            />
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
                className={`cp-btn cp-btn-sm ${bedDrawerPut ? "cp-btn-tonal" : "cp-btn-outline"}`}
                aria-pressed={bedDrawerPut}
                onClick={() => setBedDrawerPut((prev) => !prev)}
              >
                {bedDrawerPut ? "已放进明早抽屉（今晚不审案）" : "放进明早抽屉"}
              </button>
            </div>
          </div>

          <div className="cp-ws-section-flat">
            <label className="cp-label" htmlFor="bed-steady-input">
              第二步：留住今天做稳的一件普通小事（不被一次失误一票否决）
            </label>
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

          {/* Optional 30s slow exhale — pure warm rice-paper surface, zero dark night background */}
          <div className="cp-ws-bedtime-exhale">
            <div className="cp-row-between">
              <strong>可选：睡前 30 秒慢呼气（吸 4 秒 / 呼 6 秒）</strong>
              <span className="cp-help cp-tabular">
                {bedBreathLeft === 0 ? "已完成 30 秒" : `剩余 ${bedBreathLeft} 秒`}
              </span>
            </div>
            <p className="cp-help">
              {bedBreathRunning
                ? (30 - bedBreathLeft) % 10 < 4
                  ? "轻轻吸气，让腹部慢慢鼓起来"
                  : "慢慢拉长呼气，把肩膀和下巴松开"
                : "如果眼皮已经发沉，也可以直接跳过呼吸，保存手账去睡。"}
            </p>
            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                disabled={disableEffects}
                onClick={() => {
                  if (bedBreathLeft === 0) setBedBreathLeft(30);
                  setBedBreathRunning((prev) => !prev);
                }}
              >
                {bedBreathRunning ? "暂停慢呼气" : bedBreathLeft === 0 ? "再来 30 秒" : "开始 30 秒慢呼气"}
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
      )}

      {workshop === "bedtime" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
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
              <span className="cp-help">白天发现没那么严重</span>
              <strong className="cp-tabular">{morningReview.notSeriousCount} 件</strong>
            </div>
          </div>

          {morningReview.items.length === 0 ? (
            <div className="cp-stack-sm">
              <p className="cp-help">
                先在「入门」把今晚打转的小事放进明早抽屉，次日白天回来这里轻点一下三态回看。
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
                            onRecordMastery("bedtime", "l2");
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
          )}
        </div>
      )}

      {workshop === "bedtime" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">今天做稳的小事摘录墙</span>
              <span className="cp-help cp-tabular">共摘录 {steadyWall.length} 件</span>
            </div>
            <p className="cp-help">
              这些看起来平平常常的小事，正是撑起孩子安稳日常的底座，累的时候翻两行看看。
            </p>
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
              <div className="cp-ws-steady-grid">
                {steadyWall.map((item) => {
                  const copyId = `steady-${item.id}`;
                  return (
                    <div key={item.id} className="cp-ws-steady-tile">
                      <div className="cp-row-between">
                        <span className="cp-help cp-tabular">{item.savedAt}</span>
                        <button
                          type="button"
                          className="cp-topic-inline-action"
                          onClick={() => {
                            onCopyText(copyId, item.text);
                            onRecordMastery("bedtime", "l3");
                          }}
                        >
                          {copiedKey === copyId ? "已复制" : "复制"}
                        </button>
                      </div>
                      <p className="cp-quote-serif">“{item.text}”</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== WORKSHOP 8: COMPARE ==================== */}
      {workshop === "compare" && tier === "l1" && (
        <div className="cp-stack cp-ws-tier-body">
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
              <span>8–10 切换 1 分钟着陆暂停</span>
            </div>
          </div>

          {compareTemp >= 8 ? (
            <div className="cp-exp-boundary-note" role="status" aria-live="polite">
              <div className="cp-row-between">
                <strong>1 分钟着陆暂停（此刻心慌 {compareTemp} / 10）</strong>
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
                  紧急求助（{DK09_OFFICIAL_HOTLINES.map((h) => h.number).join(" / ")}）
                </AppLink>
              </div>
            </div>
          ) : (
            <div className="cp-ws-bedtime-exhale">
              <div className="cp-row-between">
                <strong>第三步：60 秒扣屏呼吸引导（随时可提前跳过）</strong>
                <span className="cp-help cp-tabular">
                  {compareSkippedBreath
                    ? "已提前跳过"
                    : compareSecondsLeft === 0
                      ? "已完成 60 秒降温"
                      : `剩余 ${compareSecondsLeft} 秒`}
                </span>
              </div>
              <p className="cp-help">
                把手机反扣到桌面远离指尖，跟着缓慢吸气 4 秒、呼气 6 秒，让大脑从别人的进度条里撤回来。
              </p>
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

          <div className="cp-ws-section-flat">
            <label className="cp-label" htmlFor="compare-reality-input">
              第四步：现实切片核对句
            </label>
            <div className="cp-pills" role="group" aria-label="现实切片核对句">
              {COMPARE_REALITY_CHECK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`cp-pill${compareReality === preset ? " is-active" : ""}`}
                  onClick={() => setCompareReality(preset)}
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
      )}

      {workshop === "compare" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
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
                    onClick={() =>
                      setCompareSelectedRules((prev) =>
                        prev.includes(rule) ? prev.filter((x) => x !== rule) : [...prev, rule],
                      )
                    }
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
              onChange={(e) => setCompareCustomRule(e.target.value)}
              placeholder="也可以补充一条你家的看群或刷帖边界"
              aria-label="自定义看群减噪边界"
            />
            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleSaveCompareBoundary}
              >
                存为我的看群减噪锚点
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
      )}

      {workshop === "compare" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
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
              {compareDropSummary.items.map((item) => (
                <div key={item.id} className="cp-ws-flat-row">
                  <div className="cp-row-between">
                    <strong>
                      {item.triggerSource}（{item.savedAt}）
                    </strong>
                    <span className="cp-ws-delta-tag cp-tabular">{item.dropLabel}</span>
                  </div>
                  {item.nextStep ? <p className="cp-help">当时一小步：{item.nextStep}</p> : null}
                  <div className="cp-ws-score-row" role="group" aria-label="补记降温后心慌分值">
                    <span className="cp-help">降温后分值：</span>
                    {SCORE_SCALE_0_TO_10.map((score) => {
                      const active = item.afterTemp === score;
                      return (
                        <button
                          key={score}
                          type="button"
                          className={`cp-ws-score-btn cp-tabular${active ? " is-active" : ""}`}
                          aria-pressed={active}
                          onClick={() => {
                            onUpdatePreventionNote(item.id, {
                              after_temp: score,
                              updatedAt: nowIsoStamp(),
                            });
                            onRecordMastery("compare", "l3");
                          }}
                        >
                          {score}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== WORKSHOP 9: HANDOFF (MANDATORY SAFETY / DV GATE) ==================== */}
      {workshop === "handoff" && tier === "l1" && (
        <div className="cp-stack cp-ws-tier-body">
          {/* Mandatory First-Screen Safety & DV/Coercion Exclusion Gate */}
          <div className="cp-exp-boundary-note" role="region" aria-label="安全与家暴胁迫硬排除确认">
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
          </div>

          {!handoffUnlocked ? (
            <div className="cp-ws-section-flat" role="status" aria-live="polite">
              <p className="cp-help">
                完成上方安全前提确认后，下方「挑一件低风险小事、只定 1 条底线与锁定喘息时间」表单会自动展开。若眼下暂无人可放心交接，确认安全后也可直接选择「将非必需家务延到明天」自我减负方案。
              </p>
            </div>
          ) : (
            <div className="cp-stack">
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
                    <label className="cp-label" htmlFor="handoff-bottom-line">
                      只定 1 条底线（守住这条就算过关）
                    </label>
                    <div className="cp-pills" role="group" aria-label="底线参考">
                      {HANDOFF_BOTTOM_LINE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`cp-pill${handoffBottomLine === preset ? " is-active" : ""}`}
                          onClick={() => setHandoffBottomLine(preset)}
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
                  锁定属于我的 15–30 分钟喘息事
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
                  保存这条放手分工小约定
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
      )}

      {workshop === "handoff" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <span className="cp-label">事后三态轻复盘（只看自己歇到了没，绝不给家人打分）</span>
            {handoffSummary.items.length === 0 ? (
              <div className="cp-stack-sm">
                <p className="cp-help">先在「入门」存下一条低风险分工或自我降级小约定，事后再回来轻点状态。</p>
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
              <div className="cp-ws-flat-list">
                {handoffSummary.items.map((item) => (
                  <div key={item.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <strong>{item.taskTitle}</strong>
                      <span className="cp-help cp-tabular">{item.savedAt}</span>
                    </div>
                    {item.restPlan ? <p className="cp-help">我的喘息事：{item.restPlan}</p> : null}
                    <div className="cp-pills" role="group" aria-label="事后三态轻复盘">
                      {HANDOFF_REVIEW_STATUSES.map((st) => {
                        const active = item.reviewStatus === st.key;
                        return (
                          <button
                            key={st.key}
                            type="button"
                            className={`cp-pill${active ? " is-active" : ""}`}
                            aria-pressed={active}
                            onClick={() => {
                              onUpdatePreventionNote(item.id, {
                                review_status: st.key,
                                updatedAt: nowIsoStamp(),
                              });
                              onRecordMastery("handoff", "l2");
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
            )}
          </div>
        </div>
      )}

      {workshop === "handoff" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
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
              <span className="cp-help">留出喘息时刻</span>
              <strong className="cp-tabular">{handoffSummary.restCount} 次</strong>
            </div>
          </div>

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
            <div className="cp-ws-flat-list">
              {handoffSummary.items.map((item) => {
                const copyId = `ho-copy-${item.id}`;
                return (
                  <div key={item.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <strong>{item.taskTitle}</strong>
                      <span className="cp-ws-soft-tag">{item.reviewLabel}</span>
                    </div>
                    {item.handoffPhrase ? (
                      <p className="cp-topic-snapshot-note">“{item.handoffPhrase}”</p>
                    ) : null}
                    {item.restPlan ? <p className="cp-help">留给自己的喘息：{item.restPlan}</p> : null}
                    {item.handoffPhrase ? (
                      <div className="cp-topic-tonight-actions">
                        <button
                          type="button"
                          className="cp-topic-inline-action"
                          onClick={() => {
                            onCopyText(copyId, item.handoffPhrase);
                            onRecordMastery("handoff", "l3");
                          }}
                        >
                          {copiedKey === copyId ? "已复制" : "复制交接句"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== WORKSHOP 10: REPAIR (MANDATORY <=7 COOLING GUARD) ==================== */}
      {workshop === "repair" && (tier === "l1" || tier === "l2") && (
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

          {repairGuard.blocked ? (
            <div className="cp-exp-boundary-note" role="status" aria-live="polite">
              <div className="cp-row-between">
                <strong>
                  {repairGuard.needsGrounding
                    ? `温度已到 ${repairGuard.temp} 分：先完成 1 分钟着陆暂停，暂不硬写修复`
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
                    紧急求助（{DK09_OFFICIAL_HOTLINES.map((h) => h.number).join(" / ")}）
                  </AppLink>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {workshop === "repair" && tier === "l1" && repairGuard.canWrite && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-principle-banner" role="note">
            <strong>温和修复的两条边界红线</strong>
            <ul className="cp-ws-plain-list">
              {REPAIR_BOUNDARY_REMINDERS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          <div className="cp-row-between">
            <span className="cp-help">已按当前学段带入参考话术，可按你平时的口吻微调</span>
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

          <div className="cp-field">
            <label className="cp-label" htmlFor="repair-step1">
              第一步：认自己刚才急了（只认语气，不自我攻击）
            </label>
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

          <div className="cp-field">
            <label className="cp-label" htmlFor="repair-step2">
              第二步：说清不是孩子不好（把情绪和孩子本身分开）
            </label>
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

          <div className="cp-field">
            <label className="cp-label" htmlFor="repair-step3">
              第三步：定一个轻量下一步约定
            </label>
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

          {repairFullPhrase ? (
            <div className="cp-ws-quote-preview">
              <div className="cp-row-between">
                <span className="cp-help">完整三步温和修复话术</span>
                <button
                  type="button"
                  className="cp-topic-inline-action"
                  onClick={() => onCopyText("repair-full-phrase", repairFullPhrase)}
                >
                  {copiedKey === "repair-full-phrase" ? "已复制" : "复制完整话术"}
                </button>
              </div>
              <p className="cp-quote-serif">“{repairFullPhrase}”</p>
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
          </div>
          {repairStatusMsg ? (
            <p className="cp-ws-inline-notice" role="status">
              {repairStatusMsg}
            </p>
          ) : null}
        </div>
      )}

      {workshop === "repair" && tier === "l2" && repairGuard.canWrite && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <span className="cp-label">一键存入「今晚试一句」，开口前扫一眼就不乱</span>
            <p className="cp-quote-serif">
              “{repairHistory[0]?.fullPhrase || repairFullPhrase}”
            </p>
            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={() => {
                  const target = repairHistory[0]?.fullPhrase || repairFullPhrase;
                  if (target) {
                    onSaveTonightPhrase(target);
                    onRecordMastery("repair", "l2");
                    setRepairStatusMsg("已存入右侧「今晚试一句」收藏清单。");
                  }
                }}
              >
                一键存入「今晚试一句」
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                onClick={() =>
                  onCopyText("repair-l2-copy", repairHistory[0]?.fullPhrase || repairFullPhrase)
                }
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

          <div className="cp-ws-section-flat">
            <span className="cp-label">情绪彻底平稳后，想把触发链理清楚？</span>
            <p className="cp-help">
              如果此刻已经完全缓过气，想复盘刚才是什么念头和身体信号一起推高了火气，可以顺着六步拆解日记慢慢写开。
            </p>
            <div className="cp-row">
              <AppLink
                to="/companion/diary?mode=six_step"
                className="cp-btn cp-btn-outline"
              >
                前往六步拆解日记 →
              </AppLink>
            </div>
          </div>
        </div>
      )}

      {workshop === "repair" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">修复后亲子回暖轻回看（只勾选真实感受，绝不打分）</span>
              <span className="cp-help cp-tabular">共 {repairHistory.length} 次修复记录</span>
            </div>

            {repairHistory.length === 0 ? (
              <div className="cp-stack-sm">
                <p className="cp-help">
                  先在「入门」确认温度降到 7 分及以下并保存一次三步修复，之后可以回到这里轻轻勾一下回暖瞬间。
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
              <div className="cp-ws-flat-list">
                {repairHistory.map((item) => {
                  const noteDraft =
                    warmthNoteDrafts[item.id] !== undefined
                      ? warmthNoteDrafts[item.id]
                      : item.warmthNote;
                  return (
                    <div key={item.id} className="cp-ws-flat-row">
                      <div className="cp-row-between">
                        <span className="cp-ws-soft-tag">{item.tempLabel}</span>
                        <span className="cp-help cp-tabular">{item.savedAt}</span>
                      </div>
                      <p className="cp-topic-snapshot-note">“{item.fullPhrase}”</p>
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
                    </div>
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
      )}

      {/* Matching Perfectionism Evidence Card Bridge */}
      <div className="cp-ws-card-bridge">
        <span className="cp-help">配套循证练习卡</span>
        <div className="cp-row cp-row-tight">
          {meta.relatedCards.map((card) => (
            <AppLink
              key={card.cardId}
              className="cp-btn cp-btn-outline cp-btn-sm cp-ws-bridge-link"
              to={`/companion/training?card_id=${encodeURIComponent(card.cardId)}`}
            >
              {card.title} →
            </AppLink>
          ))}
        </div>
      </div>
    </section>
  );
}
