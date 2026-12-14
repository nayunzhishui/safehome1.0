// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 工坊 4（先降温，再对自己说）深化与沉淀触感互动模块：
// 深化：水墨人体轮廓早 10 秒信号点亮与刹车签；沉淀：宣纸安抚卡叠牌抽看台 + 完整保留既有个人急救语录库与置顶。

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../../router";
import {
  InkParticleCanvas,
  InkStampSeal,
  InkSwipeCardDeck,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
  type InkSwipeCardItem,
  type InkSwipeDirection,
} from "../InkWashFx";
import {
  nowIsoStamp,
  type CoolDownNoteRecord,
  type IfThenAnchorRecord,
} from "../perfectionismCloudSync";
import { useGentleSpeech } from "../voiceSpeech";
import {
  BRAKE_ACTION_OPTIONS,
  BRAKE_PLAN_B_OPTIONS,
  BRAKE_SIGNAL_OPTIONS,
  DK09_OFFICIAL_HOTLINES,
  buildBodyBrakeAnchor,
  buildPersonalSoothingLibrary,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface CoolingTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface CoolingTierToysProps {
  tier: Exclude<WorkshopTierKey, "l1">;
  ownerUserId: string;
  quietSafetyMode: boolean;
  upTemp: number;
  coolDownNotes: CoolDownNoteRecord[];
  onAppendCoolDownNote: (record: CoolDownNoteRecord) => void;
  ifThenAnchors: IfThenAnchorRecord[];
  onAppendIfThenAnchor: (anchor: Partial<IfThenAnchorRecord> & { trigger?: string; action: string }) => void;
  onSaveTonightPhrase: (phrase: string) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: Exclude<WorkshopTierKey, "l1">, stampCode?: string) => void;
  onPreviewChange?: (preview: CoolingTierPreviewPayload) => void;
}

interface EarlyBodyNode {
  id: string;
  partLabel: string;
  signalText: string;
  cx: number;
  cy: number;
}

const EARLY_BODY_NODES: readonly EarlyBodyNode[] = [
  {
    id: "temple",
    partLabel: "太阳穴/眉心",
    signalText: BRAKE_SIGNAL_OPTIONS[4] || "太阳穴发胀、心里冒出“怎么又这样”",
    cx: 88,
    cy: 30,
  },
  {
    id: "jaw",
    partLabel: "牙关/咽喉",
    signalText: BRAKE_SIGNAL_OPTIONS[0] || "喉咙发紧、说话语速突然加快",
    cx: 88,
    cy: 56,
  },
  {
    id: "shoulder",
    partLabel: "肩颈",
    signalText: BRAKE_SIGNAL_OPTIONS[2] || "肩颈端起僵硬、眉头锁紧",
    cx: 124,
    cy: 76,
  },
  {
    id: "chest",
    partLabel: "胸口",
    signalText: BRAKE_SIGNAL_OPTIONS[1] || "胸口发闷、忍不住想拔高嗓门",
    cx: 88,
    cy: 100,
  },
  {
    id: "stomach",
    partLabel: "胃部",
    signalText: BRAKE_SIGNAL_OPTIONS[5] || "胃部发沉、觉得今晚全要失控",
    cx: 88,
    cy: 136,
  },
  {
    id: "hands",
    partLabel: "双手",
    signalText: BRAKE_SIGNAL_OPTIONS[3] || "手忍不住伸过去替孩子擦掉重写",
    cx: 138,
    cy: 144,
  },
];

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

interface SoothingDeckCard extends InkSwipeCardItem {
  quoteText: string;
  savedAt: string;
  temp: number;
  isPinned: boolean;
}

export function CoolingTierToys({
  tier,
  ownerUserId,
  quietSafetyMode,
  upTemp,
  coolDownNotes,
  onAppendCoolDownNote,
  ifThenAnchors,
  onAppendIfThenAnchor,
  onSaveTonightPhrase,
  onCopyText,
  copiedKey,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: CoolingTierToysProps) {
  // Enforce immediate zero-decoration quiet lock whenever tension >= 8 or quietSafetyMode
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode || upTemp >= 8, upTemp);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);
  const speech = useGentleSpeech();

  const [selectedNodeId, setSelectedNodeId] = useState<string>(EARLY_BODY_NODES[1].id);
  const [brakeSignal, setBrakeSignal] = useState<string>(EARLY_BODY_NODES[1].signalText);
  const [brakeAction, setBrakeAction] = useState<string>(BRAKE_ACTION_OPTIONS[0]);
  const [brakePlanB, setBrakePlanB] = useState<string>(BRAKE_PLAN_B_OPTIONS[0]);
  const [planBOpen, setPlanBOpen] = useState<boolean>(false);
  const [brakeStamped, setBrakeStamped] = useState<boolean>(false);
  const [brakeSavedMsg, setBrakeSavedMsg] = useState<string>("");

  const [pinnedSoothingId, setPinnedSoothingId] = useState<string>(() =>
    loadPinnedSoothingId(ownerUserId),
  );
  const [newSoothingText, setNewSoothingText] = useState<string>("");
  const [soothingMsg, setSoothingMsg] = useState<string>("");
  const [browsedIds, setBrowsedIds] = useState<string[]>([]);

  useEffect(() => {
    setPinnedSoothingId(loadPinnedSoothingId(ownerUserId));
  }, [ownerUserId]);

  // Stop speech immediately if quiet lock engages
  useEffect(() => {
    if (isQuietLocked && speech.isPlaying) {
      speech.stop();
    }
  }, [isQuietLocked, speech]);

  const brakeAnchors = useMemo(
    () => ifThenAnchors.filter((item) => item.source === "up_l2_brake"),
    [ifThenAnchors],
  );

  const soothingItems = useMemo(
    () => buildPersonalSoothingLibrary(coolDownNotes, pinnedSoothingId),
    [coolDownNotes, pinnedSoothingId],
  );

  const deckItems = useMemo<SoothingDeckCard[]>(() => {
    const remaining = soothingItems.filter((item) => !browsedIds.includes(item.id));
    return remaining.map((item) => ({
      id: item.id,
      title: item.text,
      quoteText: item.text,
      savedAt: item.savedAt,
      temp: item.temp,
      isPinned: item.isPinned,
    }));
  }, [soothingItems, browsedIds]);

  const activeNode = useMemo(
    () => EARLY_BODY_NODES.find((n) => n.id === selectedNodeId) || EARLY_BODY_NODES[0],
    [selectedNodeId],
  );

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l2") {
      onPreviewChange({
        headline: `觉察「${activeNode.partLabel}」发紧，先停 10 秒`,
        detail: brakeAction || "点亮人体部位并选一个 10 秒刹车动作",
        stampLabel: brakeStamped ? "早 10 秒签" : "身体预警",
        stamped: brakeStamped || brakeAnchors.length > 0,
      });
    } else {
      const pinned = soothingItems.find((i) => i.isPinned) || soothingItems[0];
      onPreviewChange({
        headline: pinned ? `首选安抚：“${pinned.text.slice(0, 26)}${pinned.text.length > 26 ? "…" : ""}”` : "个人急救安抚语录库",
        detail: `已攒下 ${soothingItems.length} 句安抚话`,
        stampLabel: soothingItems.length > 0 ? `留存 ${soothingItems.length} 句` : "沉淀回看",
        stamped: soothingItems.length > 0,
      });
    }
  }, [
    tier,
    activeNode.partLabel,
    brakeAction,
    brakeStamped,
    brakeAnchors.length,
    soothingItems,
    onPreviewChange,
  ]);

  function handleSelectBodyNode(node: EarlyBodyNode) {
    setSelectedNodeId(node.id);
    setBrakeSignal(node.signalText);
    setBrakeStamped(false);
    setBrakeSavedMsg("");
  }

  function handleSaveBodyBrake() {
    const anchor = buildBodyBrakeAnchor({
      signal: brakeSignal,
      action: brakeAction,
      planB: brakePlanB,
    });
    if (!anchor) {
      setBrakeSavedMsg("请先点亮或填写身体预警信号与对应刹车动作。");
      return;
    }
    onAppendIfThenAnchor(anchor);
    setBrakeStamped(true);
    onCompleteStep("l2", "cooling_brake_seal");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "ink-bloom", origin: { x: 0.5, y: 0.45 } });
    }
    setBrakeSavedMsg("已生成早 10 秒刹车签并同步云端。");
  }

  function handleTogglePinSoothing(id: string) {
    const next = pinnedSoothingId === id ? "" : id;
    setPinnedSoothingId(next);
    savePinnedSoothingId(ownerUserId, next);
    if (next) {
      onCompleteStep("l3", "cooling_soothing_pin");
      if (!isQuietLocked) {
        particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.35 } });
      }
    }
  }

  function handleDeckSwipe(card: SoothingDeckCard, dir: InkSwipeDirection) {
    if (speech.isPlaying) speech.stop();
    if (dir === "right") {
      setPinnedSoothingId(card.id);
      savePinnedSoothingId(ownerUserId, card.id);
      onCompleteStep("l3", "cooling_soothing_pin");
      setSoothingMsg("已把这一句置顶为疲惫时的首选安抚。");
      if (!isQuietLocked) {
        particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.55, y: 0.36 } });
      }
    }
    setBrowsedIds((prev) => (prev.includes(card.id) ? prev : [...prev, card.id]));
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
    onCompleteStep("l3", "cooling_soothing_add");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.55 } });
    }
    setNewSoothingText("");
    setBrowsedIds([]);
    setSoothingMsg("已收入你的个人急救安抚语录库。");
  }

  if (tier === "l2") {
    return (
      <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode || upTemp >= 8}
          currentTension={upTemp}
        />

        {/* High-Stress (>= 8) Pure Calm Grounding & DK-09 Hotlines Lock */}
        {upTemp >= 8 ? (
          <div className="cp-exp-boundary-note s17-w15-crisis-card" role="status" aria-live="polite">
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

        {/* Interactive Minimalist Ink-Brush Upper-Body Silhouette */}
        <div className="cp-ws-section-flat s17-w15-body-stage">
          <div className="cp-row-between">
            <span className="cp-label">点亮身体早 10 秒预警位置（6 个部位任选其一）</span>
            <span className="cp-help">当前点亮：{activeNode.partLabel}</span>
          </div>

          <div className="s17-w15-body-layout">
            <svg
              viewBox="0 0 176 206"
              className="s17-w15-body-svg"
              role="group"
              aria-label="水墨人体轮廓早 10 秒身体信号图"
            >
              {/* Minimalist editorial ink-brush upper-body silhouette */}
              <circle
                cx="88"
                cy="34"
                r="20"
                fill="var(--cp-surface)"
                stroke="var(--cp-ink-soft)"
                strokeWidth="1.6"
              />
              <path
                d="M78 53 L78 64 Q52 68 42 88 L30 150 Q28 160 36 161 Q44 161 48 150 L56 108 L56 196 L120 196 L120 108 L128 150 Q132 161 140 161 Q148 160 146 150 L134 88 Q124 68 98 64 L98 53"
                fill="var(--cp-surface)"
                stroke="var(--cp-ink-soft)"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Subtle inner ink collarbone stroke */}
              <path
                d="M66 74 Q88 80 110 74"
                fill="none"
                stroke="var(--cp-line)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />

              {EARLY_BODY_NODES.map((node) => {
                const active = selectedNodeId === node.id;
                return (
                  <g
                    key={node.id}
                    className={`s17-w15-body-node${active ? " is-active" : ""}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${node.partLabel}：${node.signalText}`}
                    aria-pressed={active}
                    onClick={() => handleSelectBodyNode(node)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectBodyNode(node);
                      }
                    }}
                  >
                    {active && !isQuietLocked ? (
                      <circle
                        className="s17-w15-body-halo"
                        cx={node.cx}
                        cy={node.cy}
                        r="18"
                        fill="var(--cp-body-active)"
                        stroke="var(--cp-primary)"
                        strokeWidth="1"
                      />
                    ) : null}
                    <circle
                      cx={node.cx}
                      cy={node.cy}
                      r={active ? 11 : 8.5}
                      fill={active ? "var(--cp-body-active)" : "var(--cp-body-idle)"}
                      stroke={active ? "var(--cp-primary)" : "var(--cp-control)"}
                      strokeWidth={active ? "1.6" : "1.1"}
                    />
                    <circle
                      cx={node.cx}
                      cy={node.cy}
                      r={active ? 4.8 : 3.5}
                      fill={active ? "var(--cp-primary)" : "var(--cp-surface)"}
                    />
                  </g>
                );
              })}
            </svg>

            <div className="s17-w15-body-controls">
              <div className="cp-pills" role="group" aria-label="早 10 秒身体部位快捷点选">
                {EARLY_BODY_NODES.map((node) => {
                  const active = selectedNodeId === node.id;
                  return (
                    <button
                      key={`pill-${node.id}`}
                      type="button"
                      className={`cp-pill${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => handleSelectBodyNode(node)}
                    >
                      {node.partLabel}
                    </button>
                  );
                })}
              </div>

              <div className="cp-field">
                <label className="cp-label" htmlFor="cooling-l2-signal">
                  这个部位发紧时的早 10 秒信号
                </label>
                <input
                  id="cooling-l2-signal"
                  type="text"
                  className="cp-input"
                  value={brakeSignal}
                  onChange={(e) => {
                    setBrakeSignal(e.target.value);
                    setBrakeStamped(false);
                  }}
                />
              </div>

              <div className="cp-field">
                <span className="cp-label">一察觉就先做这个 10 秒刹车动作</span>
                <div className="cp-pills" role="group" aria-label="10 秒刹车动作">
                  {BRAKE_ACTION_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={`cp-pill${brakeAction === opt ? " is-active" : ""}`}
                      aria-pressed={brakeAction === opt}
                      onClick={() => {
                        setBrakeAction(opt);
                        setBrakeStamped(false);
                      }}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  className="cp-input"
                  value={brakeAction}
                  onChange={(e) => {
                    setBrakeAction(e.target.value);
                    setBrakeStamped(false);
                  }}
                  aria-label="自定义 10 秒刹车动作"
                />
              </div>

              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  aria-expanded={planBOpen}
                  onClick={() => setPlanBOpen((prev) => !prev)}
                >
                  {planBOpen ? "收起备选兜底句" : "可选：补充已说重话时的兜底句"}
                </button>
                {planBOpen ? (
                  <div className="cp-stack-sm s17-w15-planb-drawer">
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
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Stamped 早 10 秒刹车签 Preview + Save */}
        <div className="s17-w15-brake-slip">
          <div className="cp-row-between">
            <span className="s17-w15-ticket-kicker">早 10 秒刹车签（{activeNode.partLabel}）</span>
            <InkStampSeal
              label="早 10 秒"
              stamped={brakeStamped || brakeAnchors.length > 0}
              tone="celadon"
              size="sm"
              quietSafetyMode={quietSafetyMode || upTemp >= 8}
              currentTension={upTemp}
            />
          </div>
          <p className="s17-w15-brake-line">
            <strong>一察觉：</strong>
            {brakeSignal}
          </p>
          <p className="s17-w15-brake-line">
            <strong>就先做：</strong>
            {brakeAction}
          </p>
          <div className="cp-row cp-row-tight">
            <button type="button" className="cp-btn cp-btn-secondary" onClick={handleSaveBodyBrake}>
              落印存为早 10 秒刹车锚点
            </button>
          </div>
          {brakeSavedMsg ? (
            <p className="cp-ws-inline-notice" role="status" aria-live="polite">
              {brakeSavedMsg}
            </p>
          ) : null}
        </div>

        {/* Preserved Saved Brake Anchors */}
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
    );
  }

  // ==================== L3: 沉淀 宣纸安抚卡叠牌抽看台 + 完整保留既有语录库与置顶 ====================
  return (
    <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
      <InkParticleCanvas
        ref={particleRef}
        quietSafetyMode={quietSafetyMode || upTemp >= 8}
        currentTension={upTemp}
      />

      {/* Interactive Rice-Paper Soothing Card Deck */}
      {soothingItems.length > 0 ? (
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <span className="cp-label">宣纸安抚卡叠牌抽看台</span>
            {browsedIds.length > 0 ? (
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => setBrowsedIds([])}
              >
                重新抽看全部（{soothingItems.length} 张）
              </button>
            ) : (
              <span className="cp-help">左右轻划抽看或点按按钮</span>
            )}
          </div>

          <InkSwipeCardDeck
            items={deckItems}
            onSwipe={handleDeckSwipe}
            ariaLabel="宣纸安抚卡叠牌抽看台"
            quietSafetyMode={quietSafetyMode || upTemp >= 8}
            currentTension={upTemp}
            actions={{
              left: { label: "下一张看看", tone: "neutral" },
              right: { label: "置顶为首选", tone: "celadon" },
            }}
            emptyState={
              <div className="s17-w15-deck-done">
                <p className="cp-help">这一轮安抚语录已经抽看完了，需要时随时再翻一轮。</p>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={() => setBrowsedIds([])}
                >
                  再抽一轮
                </button>
              </div>
            }
            renderCard={(card) => {
              const clipId = `soothe-deck-${card.id}`;
              const readingThis = speech.isPlaying && speech.activeClipId === clipId;
              return (
                <div className="s17-w15-soothe-card">
                  <div className="cp-row-between">
                    <span className="cp-help cp-tabular">
                      {card.savedAt}（当时 {card.temp} 分）
                    </span>
                    {card.isPinned ? (
                      <InkStampSeal
                        label="首选安抚"
                        tone="celadon"
                        size="sm"
                        quietSafetyMode={quietSafetyMode || upTemp >= 8}
                        currentTension={upTemp}
                      />
                    ) : null}
                  </div>
                  <p className="cp-quote-serif s17-w15-soothe-quote">“{card.quoteText}”</p>
                  <div className="cp-row-between">
                    <span className="cp-help">慢下来默念一遍，让肩膀轻轻落下去</span>
                    {!isQuietLocked ? (
                      <button
                        type="button"
                        data-no-swipe="true"
                        className={`s17-w15-read-btn${readingThis ? " is-reading" : ""}`}
                        onClick={() => {
                          if (readingThis) {
                            speech.stop();
                          } else {
                            speech.speak(card.quoteText, {
                              clipId,
                              rate: 0.86,
                              volume: 0.85,
                            });
                          }
                        }}
                      >
                        {readingThis ? "停止轻读" : "轻声读一遍"}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            }}
          />
        </div>
      ) : null}

      {/* Preserved Complete Personal Soothing Archive & Pin-to-Top */}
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

      {/* Preserved Add-New-Quote Form */}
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
  );
}
