// Author: Antigravity | Date: 2026-12-15 | Tool created by Antigravity
// 扩展 5 大循证工坊（6 规则松动 / 7 合上今天 / 8 断比较 / 9 放手分工 / 10 温和修复）全三阶触感互动编排面板。
// 严格落实安全守卫：睡前全程米纸暖亮零深色夜景、刷群 >=8 纯白零粒子着陆锁、放手家暴胁迫硬排除开关、修复 <=7 强制降温守卫。

import React, { useCallback } from "react";
import { AppLink } from "../../router";
import type {
  WorkshopRightRailPreview,
  WorkshopTierActionCompleteHandler,
} from "./CoreWorkshopTiersPanel";
import type {
  BedtimeClosureRecord,
  IfThenAnchorRecord,
  PreventionNoteRecord,
  RepairRecord,
  RuleRewriteRecord,
} from "./perfectionismCloudSync";
import {
  getFullWorkshopMeta,
  type ChildStageId,
  type ExtensionWorkshopKey,
  type FullWorkshopKey,
  type RuleSubMode,
  type WorkshopTierKey,
} from "./workshopSeriesData";
import { BedtimeTierToys } from "./extension/BedtimeTierToys";
import { CompareTierToys } from "./extension/CompareTierToys";
import { HandoffTierToys } from "./extension/HandoffTierToys";
import { RepairTierToys } from "./extension/RepairTierToys";
import { RuleTierToys } from "./extension/RuleTierToys";

export interface ExtensionWorkshopsPanelProps {
  workshop: ExtensionWorkshopKey;
  tier: WorkshopTierKey;
  childStage: ChildStageId;
  disableEffects: boolean;
  quietSafetyMode?: boolean;
  currentTension?: number;
  tierBar: React.ReactNode;
  guideTrigger: React.ReactNode;
  guideDrawer: React.ReactNode;
  onSwitchWorkshop: (next: FullWorkshopKey) => void;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onTierActionComplete?: WorkshopTierActionCompleteHandler;
  onRecordMastery: (workshopKey: ExtensionWorkshopKey, tierKey: WorkshopTierKey) => void;
  onPreviewChange?: (preview: WorkshopRightRailPreview) => void;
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

export function ExtensionWorkshopsPanel(props: ExtensionWorkshopsPanelProps) {
  const {
    workshop,
    tier,
    childStage,
    disableEffects,
    quietSafetyMode = false,
    currentTension = 0,
    tierBar,
    guideTrigger,
    guideDrawer,
    onSwitchWorkshop,
    onSwitchTier,
    onTierActionComplete,
    onRecordMastery,
    onPreviewChange,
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

  const effectiveQuiet = Boolean(
    quietSafetyMode ||
      disableEffects ||
      (workshop === "compare" && compareTemp >= 8) ||
      (workshop === "repair" && repairTemp !== null && repairTemp >= 8),
  );
  const effectiveTension = Math.max(
    currentTension,
    workshop === "compare" ? compareTemp : 0,
    workshop === "repair" && repairTemp !== null ? repairTemp : 0,
  );

  const emitStepComplete = useCallback(
    (targetTier: WorkshopTierKey, stampCode?: string) => {
      if (onTierActionComplete) {
        onTierActionComplete(workshop, targetTier, stampCode);
      } else {
        onRecordMastery(workshop, targetTier);
      }
    },
    [onRecordMastery, onTierActionComplete, workshop],
  );

  const emitPreview = useCallback(
    (payload: { headline: string; detail?: string; stampLabel?: string; stamped?: boolean }) => {
      onPreviewChange?.({
        workshopKey: workshop,
        tier,
        ...payload,
      });
    },
    [onPreviewChange, tier, workshop],
  );

  return (
    <section
      className={`cp-card cp-stack cp-ws-flat-card${
        workshop === "bedtime" ? " cp-ws-bedtime-light" : ""
      }${effectiveQuiet ? " s17-w15-quiet-lock s17-w610-quiet-lock" : ""}`}
      data-quiet-safety={effectiveQuiet ? "true" : undefined}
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

      {workshop === "rule" && (
        <RuleTierToys
          tier={tier}
          childStage={childStage}
          quietSafetyMode={effectiveQuiet}
          currentTension={effectiveTension}
          ruleSubMode={ruleSubMode}
          onChangeRuleSubMode={onChangeRuleSubMode}
          ruleRewrites={ruleRewrites}
          onAppendRuleRewrite={onAppendRuleRewrite}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "bedtime" && (
        <BedtimeTierToys
          tier={tier}
          childStage={childStage}
          quietSafetyMode={effectiveQuiet}
          currentTension={effectiveTension}
          bedtimeClosures={bedtimeClosures}
          onAppendBedtimeClosure={onAppendBedtimeClosure}
          onUpdateBedtimeClosure={onUpdateBedtimeClosure}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "compare" && (
        <CompareTierToys
          tier={tier}
          childStage={childStage}
          quietSafetyMode={effectiveQuiet}
          compareTemp={compareTemp}
          onChangeCompareTemp={onChangeCompareTemp}
          preventionNotes={preventionNotes}
          onAppendPreventionNote={onAppendPreventionNote}
          onUpdatePreventionNote={onUpdatePreventionNote}
          ifThenAnchors={ifThenAnchors}
          onAppendIfThenAnchor={onAppendIfThenAnchor}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "handoff" && (
        <HandoffTierToys
          tier={tier}
          childStage={childStage}
          quietSafetyMode={effectiveQuiet}
          currentTension={effectiveTension}
          handoffSafetyConfirmed={handoffSafetyConfirmed}
          onChangeHandoffSafetyConfirmed={onChangeHandoffSafetyConfirmed}
          preventionNotes={preventionNotes}
          onAppendPreventionNote={onAppendPreventionNote}
          onUpdatePreventionNote={onUpdatePreventionNote}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "repair" && (
        <RepairTierToys
          tier={tier}
          childStage={childStage}
          quietSafetyMode={effectiveQuiet}
          repairTemp={repairTemp}
          onChangeRepairTemp={onChangeRepairTemp}
          repairRecords={repairRecords}
          onAppendRepairRecord={onAppendRepairRecord}
          onUpdateRepairRecord={onUpdateRepairRecord}
          onSaveTonightPhrase={onSaveTonightPhrase}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
          onSwitchWorkshop={onSwitchWorkshop}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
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
