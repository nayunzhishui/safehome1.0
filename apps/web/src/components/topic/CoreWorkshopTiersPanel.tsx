// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 核心 5 大工坊（饼图 / 内在裁判 / 微瑕实验 / 先降温 / 气话翻卡）的「深化」与「沉淀」触感互动编排面板。
// 「入门」层级 100% 保留既有 5 个互动组件零削弱，本组件只增不删，并导出供 S17-05 复用的完成回调契约。

import React, { useCallback } from "react";
import { AppLink } from "../../router";
import type { PhraseSceneMeta, PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { trackProductEvent } from "../../services/domains/parentCompanionApi";
import { InkStampSeal, useQuietSafetyMotion } from "./InkWashFx";
import {
  getSyncBudgetNotice,
  subscribeSyncBudgetNotice,
  type CoolDownNoteRecord,
  type EffectivePhraseRecord,
  type ExperimentRecord,
  type IfThenAnchorRecord,
  type RefereeRewriteRecord,
} from "./perfectionismCloudSync";
import type { PieSlice, PieSnapshot } from "./ValuePieWorkshop";
import {
  getFullWorkshopMeta,
  type ChildStageId,
  type CoreWorkshopKey,
  type ExperimentLadderItem,
  type FullWorkshopKey,
  type WorkshopTierKey,
} from "./workshopSeriesData";
import { CoolingTierToys } from "./core/CoolingTierToys";
import { ExperimentTierToys } from "./core/ExperimentTierToys";
import { PhrasesTierToys } from "./core/PhrasesTierToys";
import { PieTierToys } from "./core/PieTierToys";
import { RefereeTierToys } from "./core/RefereeTierToys";

/** 供核心 5 工坊（S17-04）与扩展 5 工坊（S17-05）共用的三阶完成与遥测契约。 */
export type WorkshopTierActionCompleteHandler = (
  workshopKey: FullWorkshopKey,
  tier: WorkshopTierKey,
  stampCode?: string,
) => void;

/** 供右侧「深化落印台 / 沉淀手账笺」实时预览的统一数据结构。 */
export interface WorkshopRightRailPreview {
  workshopKey: FullWorkshopKey;
  tier: WorkshopTierKey;
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export {
  InkStampSeal,
  useQuietSafetyMotion,
  getSyncBudgetNotice as readWorkshopSyncBudgetNotice,
  subscribeSyncBudgetNotice as subscribeWorkshopSyncBudgetNotice,
};

/** 非阻塞上报工坊三阶完成事件（已登录时调用 POST /api/product-events，绝不阻塞 UI 或抛错）。 */
export function emitWorkshopStepCompletedEvent(
  workshopKey: FullWorkshopKey,
  tier: WorkshopTierKey,
  stage: ChildStageId,
  clientEventId: string,
): void {
  void trackProductEvent(
    "workshop_step_completed",
    {
      workshop_key: workshopKey,
      tier,
      channel: "web",
      stage,
      source: "workshop_hub",
    },
    clientEventId,
  ).catch(() => {
    // Telemetry must stay non-blocking
  });
}

export interface CoreWorkshopTiersPanelProps {
  workshop: CoreWorkshopKey;
  tier: Exclude<WorkshopTierKey, "l1">;
  childStage: ChildStageId;
  ownerUserId: string;
  quietSafetyMode?: boolean;
  currentTension?: number;
  tierBar: React.ReactNode;
  guideTrigger: React.ReactNode;
  guideDrawer: React.ReactNode;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onTierActionComplete?: WorkshopTierActionCompleteHandler;
  onRecordMastery: (workshopKey: CoreWorkshopKey, tierKey: WorkshopTierKey) => void;
  onPreviewChange?: (preview: WorkshopRightRailPreview) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  // Pie state
  nowSlices: PieSlice[];
  easeSlices: PieSlice[];
  easeEdited: boolean;
  pieSnapshots: PieSnapshot[];
  // Referee state
  refereeQuote: string;
  onChangeRefereeQuote: (value: string) => void;
  refereeVolume: number;
  onChangeRefereeReply: (value: string) => void;
  refereeRewrites: RefereeRewriteRecord[];
  onAppendRefereeRewrite: (record: RefereeRewriteRecord) => void;
  // Experiment state
  experimentRecords: ExperimentRecord[];
  onAdoptLadderExperiment: (item: ExperimentLadderItem) => void;
  onRestoreExperimentAndJump: (record: ExperimentRecord) => void;
  onAppendExperimentRecord?: (record: ExperimentRecord) => void;
  onUpdateExperimentRecord?: (id: string, patch: Partial<ExperimentRecord>) => void;
  // Cooling state
  upTemp: number;
  coolDownNotes: CoolDownNoteRecord[];
  onAppendCoolDownNote: (record: CoolDownNoteRecord) => void;
  // Phrases state
  phraseScenes: PhraseSceneMeta[];
  customSwaps: PhraseSwapItem[];
  onAddCustomSwap: (item: PhraseSwapItem) => void;
  tonightPhrases: string[];
  onSaveTonightPhrase: (phrase: string) => void;
  // Shared Stage 16 cloud collections
  ifThenAnchors: IfThenAnchorRecord[];
  onAppendIfThenAnchor: (anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string }) => void;
  effectivePhrases: EffectivePhraseRecord[];
  onMarkPhraseEffective: (
    text: string,
    options?: { scene?: string; raw_phrase?: string; source?: string; toggle?: boolean },
  ) => void;
}

export function CoreWorkshopTiersPanel(props: CoreWorkshopTiersPanelProps) {
  const {
    workshop,
    tier,
    childStage,
    ownerUserId,
    quietSafetyMode = false,
    currentTension = 0,
    tierBar,
    guideTrigger,
    guideDrawer,
    onSwitchTier,
    onTierActionComplete,
    onRecordMastery,
    onPreviewChange,
    onCopyText,
    copiedKey,
    nowSlices,
    easeSlices,
    easeEdited,
    pieSnapshots,
    refereeQuote,
    onChangeRefereeQuote,
    refereeVolume,
    onChangeRefereeReply,
    refereeRewrites,
    onAppendRefereeRewrite,
    experimentRecords,
    onAdoptLadderExperiment,
    onRestoreExperimentAndJump,
    onAppendExperimentRecord,
    onUpdateExperimentRecord,
    upTemp,
    coolDownNotes,
    onAppendCoolDownNote,
    phraseScenes,
    customSwaps,
    onAddCustomSwap,
    tonightPhrases,
    onSaveTonightPhrase,
    ifThenAnchors,
    onAppendIfThenAnchor,
    effectivePhrases,
    onMarkPhraseEffective,
  } = props;

  const meta = getFullWorkshopMeta(workshop);

  const emitStepComplete = useCallback(
    (targetTier: Exclude<WorkshopTierKey, "l1">, stampCode?: string) => {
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
      className={`cp-card cp-stack cp-ws-flat-card${quietSafetyMode ? " s17-w15-quiet-lock" : ""}`}
      data-quiet-safety={quietSafetyMode ? "true" : undefined}
      aria-label={`${meta.title}${tier === "l2" ? "深化练习" : "沉淀回看"}`}
    >
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">{meta.title}</h3>
          <p className="cp-help">
            {tier === "l2"
              ? "进阶深化体验：动手拖放、拨盘或翻面，把松动落成你家今天就能用的一小步。"
              : "日常沉淀回看：不打分、不计连胜，把你亲手留下的松动证据温和铺开。"}
          </p>
        </div>
        <div className="cp-ws-panel-head-actions">{guideTrigger}</div>
      </div>

      {tierBar}
      {guideDrawer}

      {workshop === "pie" && (
        <PieTierToys
          tier={tier}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
          nowSlices={nowSlices}
          easeSlices={easeSlices}
          easeEdited={easeEdited}
          pieSnapshots={pieSnapshots}
          ifThenAnchors={ifThenAnchors}
          onAppendIfThenAnchor={onAppendIfThenAnchor}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "referee" && (
        <RefereeTierToys
          tier={tier}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
          refereeQuote={refereeQuote}
          onChangeRefereeQuote={onChangeRefereeQuote}
          refereeVolume={refereeVolume}
          onChangeRefereeReply={onChangeRefereeReply}
          refereeRewrites={refereeRewrites}
          onAppendRefereeRewrite={onAppendRefereeRewrite}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "experiment" && (
        <ExperimentTierToys
          tier={tier}
          childStage={childStage}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
          experimentRecords={experimentRecords}
          onAdoptLadderExperiment={onAdoptLadderExperiment}
          onRestoreExperimentAndJump={onRestoreExperimentAndJump}
          onAppendExperimentRecord={onAppendExperimentRecord}
          onUpdateExperimentRecord={onUpdateExperimentRecord}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "up" && (
        <CoolingTierToys
          tier={tier}
          ownerUserId={ownerUserId}
          quietSafetyMode={quietSafetyMode}
          upTemp={upTemp}
          coolDownNotes={coolDownNotes}
          onAppendCoolDownNote={onAppendCoolDownNote}
          ifThenAnchors={ifThenAnchors}
          onAppendIfThenAnchor={onAppendIfThenAnchor}
          onSaveTonightPhrase={onSaveTonightPhrase}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
          onSwitchTier={onSwitchTier}
          onCompleteStep={emitStepComplete}
          onPreviewChange={emitPreview}
        />
      )}

      {workshop === "phrases" && (
        <PhrasesTierToys
          tier={tier}
          ownerUserId={ownerUserId}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
          phraseScenes={phraseScenes}
          customSwaps={customSwaps}
          onAddCustomSwap={onAddCustomSwap}
          tonightPhrases={tonightPhrases}
          onSaveTonightPhrase={onSaveTonightPhrase}
          effectivePhrases={effectivePhrases}
          onMarkPhraseEffective={onMarkPhraseEffective}
          onCopyText={onCopyText}
          copiedKey={copiedKey}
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
