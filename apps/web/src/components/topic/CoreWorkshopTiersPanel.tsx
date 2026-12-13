// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 核心 5 大工坊（饼图 / 内在裁判 / 微瑕实验 / 先降温 / 气话翻卡）的「深化」与「沉淀」互动面板。
// 「入门」层级 100% 保留既有 5 个互动组件零削弱，本组件只增不删。

import React, { useEffect, useMemo, useState } from "react";
import { AppLink } from "../../router";
import type { PhraseSceneMeta, PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { listDiaries, type DiaryRecord } from "../../services/domains/parentCompanionApi";
import {
  nowIsoStamp,
  type CoolDownNoteRecord,
  type EffectivePhraseRecord,
  type ExperimentRecord,
  type IfThenAnchorRecord,
  type RefereeRewriteRecord,
} from "./perfectionismCloudSync";
import { normalizeUnifiedPhraseScene, UNIFIED_PHRASE_SCENES } from "./PhraseFlipWorkshop";
import type { PieSlice, PieSnapshot } from "./ValuePieWorkshop";
import {
  BRAKE_ACTION_OPTIONS,
  BRAKE_PLAN_B_OPTIONS,
  BRAKE_SIGNAL_OPTIONS,
  buildBodyBrakeAnchor,
  buildCftProtectiveResponse,
  buildPersonalSoothingLibrary,
  buildPhraseFollowupItems,
  buildPieMicroBudgetAnchor,
  buildPieSnapshotComparison,
  CFT_DECISION_PRESETS,
  CFT_THANK_PRESETS,
  CFT_WORRY_PRESETS,
  collectSceneReplyGuides,
  DK09_OFFICIAL_HOTLINES,
  EXPERIMENT_EXPECTANCY_PRINCIPLE,
  extractDiarySnippetsForPhrases,
  extractNonParentingCandidates,
  getExperimentLadderByStage,
  getFullWorkshopMeta,
  getMicroBudgetSuggestionsForRole,
  PIE_MICRO_BUDGET_DAYS,
  summarizeExperimentExpectancyGap,
  summarizeRecurringCriticThemes,
  type ChildStageId,
  type CoreWorkshopKey,
  type ExperimentLadderBand,
  type ExperimentLadderItem,
  type WorkshopTierKey,
} from "./workshopSeriesData";

export interface CoreWorkshopTiersPanelProps {
  workshop: CoreWorkshopKey;
  tier: Exclude<WorkshopTierKey, "l1">;
  childStage: ChildStageId;
  ownerUserId: string;
  tierBar: React.ReactNode;
  guideTrigger: React.ReactNode;
  guideDrawer: React.ReactNode;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onRecordMastery: (workshopKey: CoreWorkshopKey, tierKey: WorkshopTierKey) => void;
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

const PINNED_SOOTHING_STORAGE_PREFIX = "safehome:web:pinnedSoothing:";

function loadPinnedSoothingId(ownerUserId: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(PINNED_SOOTHING_STORAGE_PREFIX + (ownerUserId || "guest")) || "";
  } catch {
    return "";
  }
}

function savePinnedSoothingId(ownerUserId: string, id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PINNED_SOOTHING_STORAGE_PREFIX + (ownerUserId || "guest"), id);
  } catch {
    // Ignore storage quota errors
  }
}

export function CoreWorkshopTiersPanel(props: CoreWorkshopTiersPanelProps) {
  const {
    workshop,
    tier,
    childStage,
    ownerUserId,
    tierBar,
    guideTrigger,
    guideDrawer,
    onSwitchTier,
    onRecordMastery,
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

  // --- Pie L2 / L3 local state ---
  const pieCandidates = useMemo(
    () => extractNonParentingCandidates(nowSlices, easeSlices, easeEdited),
    [nowSlices, easeSlices, easeEdited],
  );
  const [pieRole, setPieRole] = useState<string>(() => pieCandidates[0]?.label || "身体与休息");
  const [pieDay, setPieDay] = useState<string>(PIE_MICRO_BUDGET_DAYS[0]);
  const [pieActivity, setPieActivity] = useState<string>(() =>
    getMicroBudgetSuggestionsForRole(pieCandidates[0]?.label || "身体与休息")[0],
  );
  const [pieSyncToAnchors, setPieSyncToAnchors] = useState<boolean>(true);
  const [pieStatusMsg, setPieStatusMsg] = useState<string>("");
  const [pieBaseIdx, setPieBaseIdx] = useState<number>(1);
  const [pieLatestIdx, setPieLatestIdx] = useState<number>(0);

  useEffect(() => {
    if (!pieCandidates.some((c) => c.label === pieRole) && pieCandidates[0]) {
      const nextRole = pieCandidates[0].label;
      setPieRole(nextRole);
      setPieActivity(getMicroBudgetSuggestionsForRole(nextRole)[0] || "");
    }
  }, [pieCandidates, pieRole]);

  const pieBudgetAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "pie_l2_budget"),
    [ifThenAnchors],
  );
  const pieCompare = useMemo(
    () => buildPieSnapshotComparison(pieSnapshots, pieBaseIdx, pieLatestIdx),
    [pieSnapshots, pieBaseIdx, pieLatestIdx],
  );

  // --- Referee L2 / L3 local state ---
  const [cftWorry, setCftWorry] = useState<string>(CFT_WORRY_PRESETS[0]);
  const [cftThanks, setCftThanks] = useState<string>(CFT_THANK_PRESETS[0]);
  const [cftDecision, setCftDecision] = useState<string>(CFT_DECISION_PRESETS[0]);
  const [cftSavedMsg, setCftSavedMsg] = useState<string>("");

  const cftPreview = useMemo(
    () => buildCftProtectiveResponse({ worry: cftWorry, thanks: cftThanks, decision: cftDecision }),
    [cftWorry, cftThanks, cftDecision],
  );
  const criticThemes = useMemo(
    () => summarizeRecurringCriticThemes(refereeRewrites),
    [refereeRewrites],
  );

  // --- Experiment L2 / L3 local state ---
  const [ladderBand, setLadderBand] = useState<ExperimentLadderBand>("mild");
  const ladderData = useMemo(
    () => getExperimentLadderByStage(childStage, ladderBand),
    [childStage, ladderBand],
  );
  const expSummary = useMemo(
    () => summarizeExperimentExpectancyGap(experimentRecords),
    [experimentRecords],
  );

  // --- Up (Cooling) L2 / L3 local state ---
  const [brakeSignal, setBrakeSignal] = useState<string>(BRAKE_SIGNAL_OPTIONS[0]);
  const [brakeAction, setBrakeAction] = useState<string>(BRAKE_ACTION_OPTIONS[0]);
  const [brakePlanB, setBrakePlanB] = useState<string>(BRAKE_PLAN_B_OPTIONS[0]);
  const [brakeSavedMsg, setBrakeSavedMsg] = useState<string>("");
  const [pinnedSoothingId, setPinnedSoothingId] = useState<string>(() =>
    loadPinnedSoothingId(ownerUserId),
  );
  const [newSoothingText, setNewSoothingText] = useState<string>("");
  const [soothingMsg, setSoothingMsg] = useState<string>("");

  useEffect(() => {
    setPinnedSoothingId(loadPinnedSoothingId(ownerUserId));
  }, [ownerUserId]);

  const brakeAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "up_l2_brake"),
    [ifThenAnchors],
  );
  const soothingItems = useMemo(
    () => buildPersonalSoothingLibrary(coolDownNotes, pinnedSoothingId),
    [coolDownNotes, pinnedSoothingId],
  );

  // --- Phrases L2 / L3 local state ---
  const [diaryItems, setDiaryItems] = useState<DiaryRecord[]>([]);
  const [diaryLoaded, setDiaryLoaded] = useState<boolean>(false);
  const [draftScene, setDraftScene] = useState<string>(UNIFIED_PHRASE_SCENES[0]);
  const [draftRaw, setDraftRaw] = useState<string>("");
  const [draftBetter, setDraftBetter] = useState<string>(
    "我看你这会儿也有点累，咱们先歇五分钟喝口水，再从最简单那一步开始。",
  );
  const [phraseMsg, setPhraseMsg] = useState<string>("");
  const [guideSceneFilter, setGuideSceneFilter] = useState<string>("全部");

  useEffect(() => {
    if (workshop !== "phrases" || tier !== "l2" || !ownerUserId || diaryLoaded) return;
    let alive = true;
    listDiaries({ limit: 5 })
      .then((res) => {
        if (!alive) return;
        setDiaryItems(Array.isArray(res.items) ? res.items : []);
        setDiaryLoaded(true);
      })
      .catch(() => {
        if (alive) setDiaryLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [workshop, tier, ownerUserId, diaryLoaded]);

  const diarySnippets = useMemo(() => extractDiarySnippetsForPhrases(diaryItems, 5), [diaryItems]);
  const replyGuides = useMemo(
    () => collectSceneReplyGuides(phraseScenes, guideSceneFilter),
    [phraseScenes, guideSceneFilter],
  );
  const replyGuideSceneTabs = useMemo(() => {
    const allGuides = collectSceneReplyGuides(phraseScenes, "全部");
    const unique = Array.from(new Set(allGuides.map((g) => g.scene)));
    return ["全部", ...unique];
  }, [phraseScenes]);
  const followupItems = useMemo(
    () => buildPhraseFollowupItems(tonightPhrases, customSwaps, effectivePhrases),
    [tonightPhrases, customSwaps, effectivePhrases],
  );

  const stageLabel =
    childStage === "preschool"
      ? "学龄前"
      : childStage === "primary"
        ? "小学"
        : childStage === "teen"
          ? "初高中"
          : "通用";

  function handleSavePieBudget() {
    const anchor = buildPieMicroBudgetAnchor({
      role: pieRole,
      activity: pieActivity,
      dayLabel: pieDay,
    });
    if (!anchor) {
      setPieStatusMsg("先选一个非育儿角色并填一件 15 分钟微预算小事。");
      return;
    }
    if (pieSyncToAnchors) {
      onAppendIfThenAnchor(anchor);
    }
    onRecordMastery("pie", "l2");
    setPieStatusMsg(
      pieSyncToAnchors
        ? `已将「${pieDay}给 ${pieRole} 留 15 分钟」同步写入情境锚点。`
        : `已记下这笔 15 分钟微预算，今晚按自己的节奏试一次。`,
    );
  }

  function handleSaveCftRewrite() {
    if (!cftPreview) {
      setCftSavedMsg("先填一句它背后的担心、感谢或温和决定。");
      return;
    }
    const isoNow = nowIsoStamp();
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
    onRecordMastery("referee", "l2");
    setCftSavedMsg("已保存这段三步温和回应，并同步带入右侧调音栏。");
  }

  function handleSaveBodyBrake() {
    const anchor = buildBodyBrakeAnchor({
      signal: brakeSignal,
      action: brakeAction,
      planB: brakePlanB,
    });
    if (!anchor) {
      setBrakeSavedMsg("请先选定或填写身体预警信号与对应刹车动作。");
      return;
    }
    onAppendIfThenAnchor(anchor);
    onRecordMastery("up", "l2");
    setBrakeSavedMsg("已存为早 10 秒身体刹车锚点并同步云端。");
  }

  function handleTogglePinSoothing(id: string) {
    const next = pinnedSoothingId === id ? "" : id;
    setPinnedSoothingId(next);
    savePinnedSoothingId(ownerUserId, next);
    if (next) onRecordMastery("up", "l3");
  }

  function handleAddPersonalSoothing() {
    const clean = newSoothingText.trim();
    if (!clean) {
      setSoothingMsg("写一句你累的时候最想听见的安抚话。");
      return;
    }
    const isoNow = nowIsoStamp();
    onAppendCoolDownNote({
      id: `cool-quote-${Date.now()}`,
      temp: Math.min(upTemp, 6),
      body_parts: [],
      friend_text: "",
      self_notice: "平时先留下一句顺口的安抚语录",
      self_common: "很多用心带娃的家长，疲惫时都需要先照顾好自己。",
      self_kind: clean,
      note: "个人急救安抚语录",
      savedAt: isoNow,
      saved_at: isoNow,
    });
    onRecordMastery("up", "l3");
    setNewSoothingText("");
    setSoothingMsg("已收入你的个人急救安抚语录库。");
  }

  function handleCreateL2PhraseCard() {
    const cleanRaw = draftRaw.trim();
    const cleanBetter = draftBetter.trim();
    if (!cleanRaw || !cleanBetter) {
      setPhraseMsg("请同时填好正面脱口气话和背面稳住重说句。");
      return;
    }
    onAddCustomSwap({
      id: `custom-${Date.now()}`,
      scene: normalizeUnifiedPhraseScene(draftScene),
      raw_phrase: cleanRaw,
      child_reaction: "你为自己定制的双面换法卡，可随时翻面回看或标为管用。",
      better_phrase: cleanBetter,
    });
    onRecordMastery("phrases", "l2");
    setDraftRaw("");
    setPhraseMsg("已生成双面翻卡并同步保存，可在「入门」翻卡或「沉淀」回访。");
  }

  return (
    <section
      className="cp-card cp-stack cp-ws-flat-card"
      aria-label={`${meta.title}${tier === "l2" ? "深化练习" : "沉淀回看"}`}
    >
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">{meta.title}</h3>
          <p className="cp-help">
            {tier === "l2"
              ? "进阶深化练习：把「入门」里看见的松动，落成一条你家具体可用的小动作或话术。"
              : "日常沉淀回看：不打分、不计连胜，只把你亲手留下的松动证据温和整理给你。"}
          </p>
        </div>
        <div className="cp-ws-panel-head-actions">{guideTrigger}</div>
      </div>

      {tierBar}
      {guideDrawer}

      {/* ==================== 1. PIE L2 / L3 ==================== */}
      {workshop === "pie" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <span className="cp-label">第一步：选一块非育儿角色，留出一笔 15 分钟微预算</span>
            <p className="cp-help">
              不追求一口气把生活翻天覆地，只从你饼图里的非育儿支点挑一块，本周给它留完整 15 分钟。
            </p>
            <div className="cp-pills" role="group" aria-label="非育儿角色候选">
              {pieCandidates.map((cand) => {
                const active = pieRole === cand.label;
                return (
                  <button
                    key={cand.id}
                    type="button"
                    className={`cp-pill${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => {
                      setPieRole(cand.label);
                      setPieActivity(getMicroBudgetSuggestionsForRole(cand.label)[0] || "");
                      setPieStatusMsg("");
                    }}
                  >
                    {cand.label}（{cand.deltaLabel}）
                  </button>
                );
              })}
            </div>
          </div>

          <div className="cp-ws-section-flat">
            <span className="cp-label">第二步：挑一个现实可行的时间空档</span>
            <div className="cp-pills" role="group" aria-label="微预算时间空档">
              {PIE_MICRO_BUDGET_DAYS.map((day) => (
                <button
                  key={day}
                  type="button"
                  className={`cp-pill${pieDay === day ? " is-active" : ""}`}
                  aria-pressed={pieDay === day}
                  onClick={() => setPieDay(day)}
                >
                  {day}
                </button>
              ))}
            </div>
          </div>

          <div className="cp-ws-section-flat">
            <label className="cp-label" htmlFor="pie-l2-activity">
              第三步：这 15 分钟打算怎样舒服地度过（点参考或自己改）
            </label>
            <div className="cp-pills" role="group" aria-label="15 分钟微预算参考">
              {getMicroBudgetSuggestionsForRole(pieRole).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`cp-pill${pieActivity === item ? " is-active" : ""}`}
                  aria-pressed={pieActivity === item}
                  onClick={() => setPieActivity(item)}
                >
                  {item}
                </button>
              ))}
            </div>
            <input
              id="pie-l2-activity"
              type="text"
              className="cp-input"
              value={pieActivity}
              onChange={(e) => setPieActivity(e.target.value)}
              placeholder="写一件 15 分钟纯粹为了自己舒服的小事"
            />

            <label className="cp-ws-check-row">
              <input
                type="checkbox"
                checked={pieSyncToAnchors}
                onChange={(e) => setPieSyncToAnchors(e.target.checked)}
              />
              <span>同步写入我的「如果-就」情境锚点，与小程序共享提醒</span>
            </label>

            <div className="cp-row cp-row-tight">
              <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSavePieBudget}>
                保存这笔 15 分钟微预算
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => onSwitchTier("l1")}
              >
                回「入门」继续调饼图
              </button>
            </div>
            {pieStatusMsg ? (
              <p className="cp-ws-inline-notice" role="status" aria-live="polite">
                {pieStatusMsg}
              </p>
            ) : null}
          </div>

          {pieBudgetAnchors.length > 0 ? (
            <div className="cp-ws-section-flat">
              <div className="cp-row-between">
                <span className="cp-label">已存下的非育儿微预算</span>
                <span className="cp-help cp-tabular">{pieBudgetAnchors.length} 条</span>
              </div>
              <div className="cp-ws-flat-list">
                {pieBudgetAnchors.slice(0, 5).map((item) => (
                  <div key={item.id} className="cp-ws-flat-row">
                    <strong>{item.trigger}</strong>
                    <p className="cp-help">{item.action}</p>
                    {item.plan_b ? <span className="cp-help">备选兜底：{item.plan_b}</span> : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {workshop === "pie" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">跨日期两张价值饼图对照</span>
              <span className="cp-help cp-tabular">共留存 {pieCompare.snapshotCount} 张快照</span>
            </div>
            <p className="cp-ws-lead-summary">{pieCompare.headline}</p>

            {!pieCompare.available ? (
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={() => onSwitchTier("l1")}
                >
                  回到「入门」保存一张价值饼图快照
                </button>
              </div>
            ) : (
              <>
                <div className="cp-ws-dual-selects">
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="pie-l3-base">
                      较早对照快照
                    </label>
                    <select
                      id="pie-l3-base"
                      className="cp-input"
                      value={pieCompare.baseIndex}
                      onChange={(e) => setPieBaseIdx(Number(e.target.value))}
                    >
                      {pieCompare.snapshots.map((snap, idx) => (
                        <option key={snap.id} value={idx}>
                          {snap.dateLabel}（{snap.modeLabel}）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="pie-l3-latest">
                      较新对照快照
                    </label>
                    <select
                      id="pie-l3-latest"
                      className="cp-input"
                      value={pieCompare.latestIndex}
                      onChange={(e) => setPieLatestIdx(Number(e.target.value))}
                    >
                      {pieCompare.snapshots.map((snap, idx) => (
                        <option key={snap.id} value={idx}>
                          {snap.dateLabel}（{snap.modeLabel}）
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="cp-ws-compare-bars">
                  {pieCompare.deltas.map((row) => (
                    <div key={row.label} className="cp-ws-compare-item">
                      <div className="cp-row-between">
                        <strong>{row.label}</strong>
                        <span
                          className={`cp-ws-delta-tag cp-tabular${
                            row.direction === "up"
                              ? " is-up"
                              : row.direction === "down"
                                ? " is-down"
                                : ""
                          }`}
                        >
                          {row.basePct}% → {row.latestPct}%（{row.deltaText}）
                        </span>
                      </div>
                      <div className="cp-ws-dual-bar-group" aria-hidden="true">
                        <div className="cp-ws-dual-bar-row">
                          <span className="cp-help">较早</span>
                          <div className="cp-exp-gap-track">
                            <div
                              className="cp-ws-bar-fill is-warm"
                              style={{ width: `${Math.max(2, row.basePct)}%` }}
                            />
                          </div>
                          <span className="cp-help cp-tabular">{row.basePct}%</span>
                        </div>
                        <div className="cp-ws-dual-bar-row">
                          <span className="cp-help">较新</span>
                          <div className="cp-exp-gap-track">
                            <div
                              className="cp-ws-bar-fill is-celadon"
                              style={{ width: `${Math.max(2, row.latestPct)}%` }}
                            />
                          </div>
                          <span className="cp-help cp-tabular">{row.latestPct}%</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="cp-row cp-row-tight">
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => {
                      onRecordMastery("pie", "l3");
                      setPieStatusMsg("已记下这次跨日期饼图回看。");
                    }}
                  >
                    记下这次跨期回看
                  </button>
                  {pieStatusMsg ? (
                    <span className="cp-help" role="status">
                      {pieStatusMsg}
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ==================== 2. REFEREE L2 / L3 ==================== */}
      {workshop === "referee" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <label className="cp-label" htmlFor="cft-quote-input">
              此刻在耳边播报的苛责原话
            </label>
            <input
              id="cft-quote-input"
              type="text"
              className="cp-input"
              value={refereeQuote}
              onChange={(e) => onChangeRefereeQuote(e.target.value)}
              placeholder="写下脑子里责备自己的那句话"
            />
          </div>

          <div className="cp-ws-section-flat">
            <span className="cp-label">第一步：听懂它其实在替我担心什么</span>
            <div className="cp-pills" role="group" aria-label="保护初衷担心选项">
              {CFT_WORRY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`cp-pill${cftWorry === preset ? " is-active" : ""}`}
                  aria-pressed={cftWorry === preset}
                  onClick={() => setCftWorry(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="cp-input"
              value={cftWorry}
              onChange={(e) => setCftWorry(e.target.value)}
              placeholder="例如：怕孩子以后吃亏或被落下"
              aria-label="它在替我担心什么"
            />
          </div>

          <div className="cp-ws-section-flat">
            <span className="cp-label">第二步：先对这份保护初衷说一句谢谢</span>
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
            <input
              type="text"
              className="cp-input"
              value={cftThanks}
              onChange={(e) => setCftThanks(e.target.value)}
              aria-label="对保护初衷说谢谢"
            />
          </div>

          <div className="cp-ws-section-flat">
            <span className="cp-label">第三步：由我来做一个温和、现实的决定</span>
            <div className="cp-pills" role="group" aria-label="温和决定选项">
              {CFT_DECISION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`cp-pill${cftDecision === preset ? " is-active" : ""}`}
                  aria-pressed={cftDecision === preset}
                  onClick={() => setCftDecision(preset)}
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
          </div>

          {cftPreview ? (
            <div className="cp-ws-quote-preview">
              <span className="cp-help">合成后的友善回应预览</span>
              <p className="cp-quote-serif">{cftPreview}</p>
            </div>
          ) : null}

          <div className="cp-row cp-row-tight">
            <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSaveCftRewrite}>
              存入调音记录并带入右侧回应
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
      )}

      {workshop === "referee" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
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

          {criticThemes.totalCount > 0 ? (
            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                onClick={() => {
                  onRecordMastery("referee", "l3");
                  setCftSavedMsg("已记下这次高频苛责主题回看。");
                }}
              >
                记下这次沉淀回看
              </button>
              {cftSavedMsg ? <span className="cp-help">{cftSavedMsg}</span> : null}
            </div>
          ) : null}
        </div>
      )}

      {/* ==================== 3. EXPERIMENT L2 / L3 ==================== */}
      {workshop === "experiment" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-principle-banner" role="note">
            <strong>微瑕实验温和原则</strong>
            <p>{EXPERIMENT_EXPECTANCY_PRINCIPLE}</p>
          </div>

          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">按当前学段（{stageLabel}）切换实验阶梯</span>
              <div className="cp-pills" role="group" aria-label="切换实验不安感强度阶梯">
                <button
                  type="button"
                  className={`cp-pill${ladderBand === "mild" ? " is-active" : ""}`}
                  aria-pressed={ladderBand === "mild"}
                  onClick={() => setLadderBand("mild")}
                >
                  轻度（2–3 分）
                </button>
                <button
                  type="button"
                  className={`cp-pill${ladderBand === "moderate" ? " is-active" : ""}`}
                  aria-pressed={ladderBand === "moderate"}
                  onClick={() => setLadderBand("moderate")}
                >
                  中度（4–6 分）
                </button>
              </div>
            </div>

            <div className="cp-ws-flat-list">
              {ladderData.items.map((item) => (
                <div key={item.id} className="cp-ws-flat-row">
                  <div className="cp-row-between">
                    <strong>{item.label}</strong>
                    <span className="cp-ws-soft-tag cp-tabular">{ladderData.rangeLabel}</span>
                  </div>
                  <p className="cp-help">常见担心：{item.worry}</p>
                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary cp-btn-sm"
                      onClick={() => {
                        onAdoptLadderExperiment(item);
                        onRecordMastery("experiment", "l2");
                      }}
                    >
                      选这件带入对照尺开始实验
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {workshop === "experiment" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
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

          {expSummary.pendingItems.length > 0 ? (
            <div className="cp-ws-section-flat">
              <span className="cp-label">等待补记事后结果（点一下直接切回对照尺）</span>
              <div className="cp-ws-flat-list">
                {expSummary.pendingItems.map((rec) => (
                  <div key={rec.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <strong>{rec.label}</strong>
                      <span className="cp-help cp-tabular">事前担心 {rec.worry_scale} / 10</span>
                    </div>
                    {rec.worry ? <p className="cp-help">当时担心：{rec.worry}</p> : null}
                    <div className="cp-row">
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                        onClick={() => onRestoreExperimentAndJump(rec)}
                      >
                        一键切回补记事后结果
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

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
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={() => onRecordMastery("experiment", "l3")}
                >
                  记为一次现实证据回看
                </button>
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
      )}

      {/* ==================== 4. UP (COOLING) L2 / L3 ==================== */}
      {workshop === "up" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          {upTemp >= 8 ? (
            <div className="cp-exp-boundary-note" role="status" aria-live="polite">
              <strong>此刻情绪温度已到 {upTemp} / 10，先着陆再制定信号卡</strong>
              <p className="cp-experiment-boundary-copy">
                高紧绷时不必急着规划以后；请先回到「入门」完成 1 分钟着陆暂停，或随时拨打官方热线支持。
              </p>
              <div className="cp-row cp-row-tight">
                <button
                  type="button"
                  className="cp-btn cp-btn-warm cp-btn-sm"
                  onClick={() => onSwitchTier("l1")}
                >
                  回到「入门」1 分钟着陆暂停
                </button>
                <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                  紧急求助（{DK09_OFFICIAL_HOTLINES.map((h) => h.number).join(" / ")}）
                </AppLink>
              </div>
            </div>
          ) : null}

          <div className="cp-ws-section-flat">
            <span className="cp-label">第一步：认出早 10 秒出现的身体刹车信号</span>
            <div className="cp-pills" role="group" aria-label="身体预警信号">
              {BRAKE_SIGNAL_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`cp-pill${brakeSignal === opt ? " is-active" : ""}`}
                  aria-pressed={brakeSignal === opt}
                  onClick={() => setBrakeSignal(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="cp-input"
              value={brakeSignal}
              onChange={(e) => setBrakeSignal(e.target.value)}
              aria-label="早 10 秒身体刹车信号"
            />
          </div>

          <div className="cp-ws-section-flat">
            <span className="cp-label">第二步：一察觉这个信号，就先做这个 10 秒小动作</span>
            <div className="cp-pills" role="group" aria-label="身体刹车动作">
              {BRAKE_ACTION_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`cp-pill${brakeAction === opt ? " is-active" : ""}`}
                  aria-pressed={brakeAction === opt}
                  onClick={() => setBrakeAction(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="cp-input"
              value={brakeAction}
              onChange={(e) => setBrakeAction(e.target.value)}
              aria-label="立刻做的身体刹车动作"
            />
          </div>

          <div className="cp-ws-section-flat">
            <span className="cp-label">第三步：如果已经冲口说出重话（备选兜底）</span>
            <div className="cp-pills" role="group" aria-label="备选兜底方案">
              {BRAKE_PLAN_B_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`cp-pill${brakePlanB === opt ? " is-active" : ""}`}
                  aria-pressed={brakePlanB === opt}
                  onClick={() => setBrakePlanB(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="cp-input"
              value={brakePlanB}
              onChange={(e) => setBrakePlanB(e.target.value)}
              aria-label="备选兜底方案"
            />
            <div className="cp-row cp-row-tight">
              <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSaveBodyBrake}>
                保存为早 10 秒身体刹车锚点
              </button>
            </div>
            {brakeSavedMsg ? (
              <p className="cp-ws-inline-notice" role="status" aria-live="polite">
                {brakeSavedMsg}
              </p>
            ) : null}
          </div>

          {brakeAnchors.length > 0 ? (
            <div className="cp-ws-section-flat">
              <span className="cp-label">我的身体刹车信号卡（{brakeAnchors.length} 条）</span>
              <div className="cp-ws-flat-list">
                {brakeAnchors.slice(0, 5).map((item) => (
                  <div key={item.id} className="cp-ws-flat-row">
                    <strong>如果察觉：{item.trigger}</strong>
                    <p className="cp-topic-snapshot-note">就先做：{item.action}</p>
                    {item.plan_b ? <span className="cp-help">兜底：{item.plan_b}</span> : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {workshop === "up" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">我的个人急救安抚语录库</span>
              <span className="cp-help cp-tabular">共 {soothingItems.length} 句（可置顶 1 句）</span>
            </div>
            <p className="cp-help">
              挑一句最能让你肩膀松下来的话置顶，下次电量见底时不用绞尽脑汁重新想。
            </p>

            {soothingItems.length === 0 ? (
              <p className="cp-help">
                在「入门」完成自我关怀翻卡保存后会自动汇总到这里，也可以直接在下方写一句留作备用。
              </p>
            ) : (
              <div className="cp-ws-flat-list">
                {soothingItems.map((item) => {
                  const copyId = `soothe-${item.id}`;
                  return (
                    <div
                      key={item.id}
                      className={`cp-ws-flat-row${item.isPinned ? " is-pinned" : ""}`}
                    >
                      <div className="cp-row-between">
                        <span className="cp-help cp-tabular">
                          {item.isPinned ? "已置顶首选 / " : ""}
                          {item.savedAt}（当时 {item.temp} 分）
                        </span>
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => handleTogglePinSoothing(item.id)}
                          >
                            {item.isPinned ? "取消置顶" : "置顶"}
                          </button>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => onCopyText(copyId, item.text)}
                          >
                            {copiedKey === copyId ? "已复制" : "复制"}
                          </button>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => onSaveTonightPhrase(item.text)}
                          >
                            存今晚试一句
                          </button>
                        </div>
                      </div>
                      <p className="cp-quote-serif">“{item.text}”</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="cp-ws-section-flat">
            <label className="cp-label" htmlFor="new-soothing-quote">
              随手补一句留给疲惫时的自己
            </label>
            <div className="cp-row cp-row-tight">
              <input
                id="new-soothing-quote"
                type="text"
                className="cp-input"
                value={newSoothingText}
                onChange={(e) => setNewSoothingText(e.target.value)}
                placeholder="例如：我今天已经撑了一整天，先歇十分钟也不算偷懒。"
              />
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={handleAddPersonalSoothing}
              >
                收入语录库
              </button>
            </div>
            {soothingMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {soothingMsg}
              </p>
            ) : null}
          </div>
        </div>
      )}

      {/* ==================== 5. PHRASES L2 / L3 ==================== */}
      {workshop === "phrases" && tier === "l2" && (
        <div className="cp-stack cp-ws-tier-body">
          {/* One-click import from recent diaries */}
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">一键从近期日记带入原话，自建专属双面卡</span>
              <AppLink to="/companion/diary" className="cp-text-link">
                去记一件事 →
              </AppLink>
            </div>
            {!ownerUserId ? (
              <p className="cp-help">登录后可在这里一键带入你近期日记里记过的原话，未登录也可直接手写双面卡。</p>
            ) : diarySnippets.length === 0 ? (
              <p className="cp-help">近期日记里还没有可带入的原话，你可以直接在下方手写一张你家专属翻卡。</p>
            ) : (
              <div className="cp-pills" role="group" aria-label="从近期日记带入原话">
                {diarySnippets.map((snip) => (
                  <button
                    key={snip.id}
                    type="button"
                    className={`cp-pill${draftRaw === snip.fullText ? " is-active" : ""}`}
                    onClick={() => {
                      setDraftRaw(snip.fullText);
                      const mappedScene = normalizeUnifiedPhraseScene(snip.scene);
                      if ((UNIFIED_PHRASE_SCENES as readonly string[]).includes(mappedScene)) {
                        setDraftScene(mappedScene);
                      }
                      setPhraseMsg("已从近期日记带入原话，微调背面稳住说法即可生成翻卡。");
                    }}
                  >
                    {snip.scene}：{snip.shortLabel}
                  </button>
                ))}
              </div>
            )}

            <div className="cp-pills" role="group" aria-label="选择翻卡场景">
              {UNIFIED_PHRASE_SCENES.slice(0, 8).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  className={`cp-pill${draftScene === sc ? " is-active" : ""}`}
                  aria-pressed={draftScene === sc}
                  onClick={() => setDraftScene(sc)}
                >
                  {sc}
                </button>
              ))}
            </div>

            <div className="cp-field">
              <label className="cp-label" htmlFor="l2-phrase-raw">
                正面：容易脱口而出的原话
              </label>
              <input
                id="l2-phrase-raw"
                type="text"
                className="cp-input"
                value={draftRaw}
                onChange={(e) => setDraftRaw(e.target.value)}
                placeholder="点上方日记原话带入，或直接写一句常脱口而出的急话"
              />
            </div>

            <div className="cp-field">
              <label className="cp-label" htmlFor="l2-phrase-better">
                背面：停三秒后的稳住重说版
              </label>
              <textarea
                id="l2-phrase-better"
                className="cp-textarea cp-phrase-composer-textarea"
                value={draftBetter}
                onChange={(e) => setDraftBetter(e.target.value)}
                placeholder="写一句既守住边界又不伤关系的顺口回应"
              />
            </div>

            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleCreateL2PhraseCard}
              >
                生成双面翻卡并同步
              </button>
            </div>
            {phraseMsg ? (
              <p className="cp-ws-inline-notice" role="status">
                {phraseMsg}
              </p>
            ) : null}
          </div>

          {/* 3-second reply guides */}
          <div className="cp-ws-section-flat">
            <span className="cp-label">3 秒接话指南（孩子顶回来时怎样接住不升级）</span>
            <div className="cp-pills" role="group" aria-label="按场景筛选 3 秒接话指南">
              {replyGuideSceneTabs.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  className={`cp-pill${guideSceneFilter === sc ? " is-active" : ""}`}
                  aria-pressed={guideSceneFilter === sc}
                  onClick={() => setGuideSceneFilter(sc)}
                >
                  {sc}
                </button>
              ))}
            </div>

            <div className="cp-ws-flat-list">
              {replyGuides.slice(0, 6).map((guide) => {
                const copyId = `rguide-${guide.id}`;
                return (
                  <div key={guide.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <span className="cp-ws-soft-tag">{guide.scene}</span>
                      <div className="cp-topic-tonight-actions">
                        <button
                          type="button"
                          className="cp-topic-inline-action"
                          onClick={() => onCopyText(copyId, guide.reply)}
                        >
                          {copiedKey === copyId ? "已复制" : "复制接话"}
                        </button>
                        <button
                          type="button"
                          className="cp-topic-inline-action"
                          onClick={() => {
                            onSaveTonightPhrase(guide.reply);
                            onRecordMastery("phrases", "l2");
                          }}
                        >
                          存今晚试一句
                        </button>
                      </div>
                    </div>
                    <p className="cp-help">{guide.trigger}</p>
                    <p className="cp-topic-snapshot-note">{guide.reply}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {workshop === "phrases" && tier === "l3" && (
        <div className="cp-stack cp-ws-tier-body">
          <div className="cp-ws-section-flat">
            <div className="cp-row-between">
              <span className="cp-label">次日轻回访：把真正在家里顺手的话标为「管用」</span>
              <span className="cp-help cp-tabular">已标管用 {effectivePhrases.length} 句</span>
            </div>
            <p className="cp-help">
              不是每句参考话都适合每家；试过觉得顺口、能帮气氛松一点的，轻点标为「管用」同步留档。
            </p>

            {followupItems.length === 0 ? (
              <div className="cp-stack-sm">
                <p className="cp-help">
                  先在「入门」收藏一句「今晚试一句」或在「深化」建一张双面翻卡，次日就可以来这里标为管用。
                </p>
                <div className="cp-row">
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => onSwitchTier("l1")}
                  >
                    回「入门」挑一句今晚试试
                  </button>
                </div>
              </div>
            ) : (
              <div className="cp-ws-flat-list">
                {followupItems.map((item) => (
                  <div key={item.id} className="cp-ws-flat-row">
                    <div className="cp-row-between">
                      <span className="cp-ws-soft-tag">
                        {item.scene}（{item.sourceLabel}）
                      </span>
                      <button
                        type="button"
                        className={`cp-btn cp-btn-sm ${
                          item.isEffective ? "cp-btn-tonal" : "cp-btn-outline"
                        }`}
                        aria-pressed={item.isEffective}
                        onClick={() => {
                          onMarkPhraseEffective(item.betterPhrase, {
                            scene: item.scene,
                            raw_phrase: item.rawPhrase,
                            source: "phrases_l3_followup",
                            toggle: true,
                          });
                          if (!item.isEffective) onRecordMastery("phrases", "l3");
                        }}
                      >
                        {item.isEffective ? "已标为管用" : "标为管用"}
                      </button>
                    </div>
                    {item.rawPhrase ? <p className="cp-help">原话：{item.rawPhrase}</p> : null}
                    <p className="cp-topic-snapshot-note">“{item.betterPhrase}”</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {effectivePhrases.length > 0 ? (
            <div className="cp-ws-section-flat">
              <span className="cp-label">我家验证过管用的话术本</span>
              <div className="cp-ws-flat-list">
                {effectivePhrases.slice(0, 8).map((ep) => {
                  const copyId = `ep-${ep.id}`;
                  return (
                    <div key={ep.id} className="cp-ws-flat-row">
                      <div className="cp-row-between">
                        <span className="cp-ws-soft-tag">{ep.scene}</span>
                        <button
                          type="button"
                          className="cp-topic-inline-action"
                          onClick={() => onCopyText(copyId, ep.text)}
                        >
                          {copiedKey === copyId ? "已复制" : "复制这句"}
                        </button>
                      </div>
                      <p className="cp-topic-snapshot-note">“{ep.text}”</p>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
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
