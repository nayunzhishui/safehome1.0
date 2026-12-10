// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../router";
import { BreathingCeladonOrb, type BreathOrbStage } from "../BreathingCeladonOrb";
import { triggerQuickCardModal } from "../CompanionShell";
import { SpringNumberTicker } from "../SpringNumberTicker";

export const COMMON_HUMANITY_PRESETS = [
  {
    label: "带娃耗竭",
    text: "很多正在带娃的家长，累到傍晚也会绷不住。",
  },
  {
    label: "两头承压",
    text: "工作和家务两头压过来时，换作谁都会有电量见底的时候。",
  },
  {
    label: "盯作业急火",
    text: "辅导作业时突然心慌发火，是很多家长都会卡住的共同时刻。",
  },
] as const;

export const FRIEND_PRESET_OPTIONS = [
  {
    label: "撑了一整天",
    text: "你今天已经撑了一整天了，刚才急了一下，不代表你不够用心。",
  },
  {
    label: "谁都会绷不住",
    text: "换作谁连着忙工作又盯作业都会绷不住，先歇五分钟再说。",
  },
  {
    label: "今晚先放过自己",
    text: "这一件没顾全真的没关系，你已经为家里操心够多了，今晚早点歇。",
  },
] as const;

export const FRIEND_PRESETS = FRIEND_PRESET_OPTIONS.map((item) => item.text);

interface BodyHotspot {
  id: string;
  label: string;
  short: string;
  cx: number;
  cy: number;
}

const BODY_HOTSPOTS: readonly BodyHotspot[] = [
  { id: "throat", label: "喉咙发堵", short: "喉咙", cx: 76, cy: 58 },
  { id: "shoulder", label: "肩颈僵硬", short: "肩颈", cx: 108, cy: 74 },
  { id: "chest", label: "胸口发紧", short: "胸口", cx: 76, cy: 96 },
  { id: "stomach", label: "胃部发沉", short: "胃", cx: 76, cy: 132 },
];

export function flipFriendSentenceToSelf(raw: string): string {
  const text = raw.trim();
  if (!text) return "我今天已经撑了很久了，刚才绷紧一下不代表我不够用心，先给自己缓一口气。";
  return text
    .replace(/换作谁/g, "很多正在带娃的家长遇到这样")
    .replace(/你别再/g, "我不用再")
    .replace(/你别/g, "我不用")
    .replace(/你不要/g, "我不用")
    .replace(/你先别/g, "我先不用")
    .replace(/你完全可以/g, "我完全允许自己")
    .replace(/你可以/g, "我允许自己")
    .replace(/你已经/g, "我已经")
    .replace(/你/g, "我")
    .replace(/她|他/g, "我自己");
}

export interface CoolingCompassionWorkshopProps {
  upTemp: number;
  onChangeUpTemp: (value: number) => void;
  bodyParts: string[];
  onToggleBodyPart: (part: string) => void;
  friendText: string;
  onChangeFriendText: (value: string) => void;
  flippedToSelf: boolean;
  onFlipToSelf: (flipped: boolean) => void;
  selfNotice: string;
  onChangeSelfNotice: (value: string) => void;
  selfCommon: string;
  onChangeSelfCommon: (value: string) => void;
  selfKind: string;
  onChangeSelfKind: (value: string) => void;
  guideTrigger?: React.ReactNode;
  guideDrawer?: React.ReactNode;
}

export function CoolingCompassionWorkshop({
  upTemp,
  onChangeUpTemp,
  bodyParts,
  onToggleBodyPart,
  friendText,
  onChangeFriendText,
  flippedToSelf,
  onFlipToSelf,
  selfNotice,
  onChangeSelfNotice,
  selfCommon,
  onChangeSelfCommon,
  selfKind,
  onChangeSelfKind,
  guideTrigger,
  guideDrawer,
}: CoolingCompassionWorkshopProps) {
  // 30s Breath countdown: 4s inhale expand / 6s exhale contract (10s per cycle x 3)
  const [breathRunning, setBreathRunning] = useState(false);
  const [breathLeft, setBreathLeft] = useState(30);
  const breathTimerRef = useRef<number | null>(null);

  // 1-minute grounding pause timer when emotion temperature >= 8
  const [groundRunning, setGroundRunning] = useState(false);
  const [groundLeft, setGroundLeft] = useState(60);
  const groundTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!breathRunning) {
      if (breathTimerRef.current !== null) {
        window.clearInterval(breathTimerRef.current);
        breathTimerRef.current = null;
      }
      return;
    }
    breathTimerRef.current = window.setInterval(() => {
      setBreathLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => {
      if (breathTimerRef.current !== null) {
        window.clearInterval(breathTimerRef.current);
        breathTimerRef.current = null;
      }
    };
  }, [breathRunning]);

  useEffect(() => {
    if (breathRunning && breathLeft === 0) setBreathRunning(false);
  }, [breathRunning, breathLeft]);

  // Safety lock: when heat >= 8, pause 30s breathing so only the calm 1-minute grounding timer runs
  useEffect(() => {
    if (upTemp >= 8 && breathRunning) {
      setBreathRunning(false);
    }
  }, [upTemp, breathRunning]);

  useEffect(() => {
    if (!groundRunning) {
      if (groundTimerRef.current !== null) {
        window.clearInterval(groundTimerRef.current);
        groundTimerRef.current = null;
      }
      return;
    }
    groundTimerRef.current = window.setInterval(() => {
      setGroundLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => {
      if (groundTimerRef.current !== null) {
        window.clearInterval(groundTimerRef.current);
        groundTimerRef.current = null;
      }
    };
  }, [groundRunning]);

  useEffect(() => {
    if (groundRunning && groundLeft === 0) setGroundRunning(false);
  }, [groundRunning, groundLeft]);

  const breathPhase = useMemo<{
    cls: string;
    orbStage: BreathOrbStage;
    label: string;
    sub: string;
  }>(() => {
    if (!breathRunning && breathLeft === 30) {
      return { cls: "", orbStage: "hold", label: "准备开始", sub: "吸 4 秒，呼 6 秒" };
    }
    if (breathLeft === 0) {
      return { cls: "", orbStage: "hold", label: "已完成 30 秒", sub: "感受肩膀落下来一点" };
    }
    const elapsed = 30 - breathLeft;
    const cycle = elapsed % 10;
    if (cycle < 4) {
      return {
        cls: "is-inhale",
        orbStage: "inhale",
        label: "慢慢吸气",
        sub: `吸气 ${4 - cycle} 秒，胸廓展开`,
      };
    }
    return {
      cls: "is-exhale",
      orbStage: "exhale",
      label: "舒缓呼气",
      sub: `呼气 ${10 - cycle} 秒，肩膀下沉`,
    };
  }, [breathRunning, breathLeft]);

  function handleTriggerFlipToSelf() {
    const flipped = flipFriendSentenceToSelf(friendText);
    onChangeSelfKind(flipped);
    if (!selfNotice.trim()) {
      onChangeSelfNotice(
        bodyParts.length
          ? `此刻情绪在 ${upTemp} 分，${bodyParts.join("、")}，我确实觉得不好受。`
          : `此刻情绪在 ${upTemp} 分，我心里确实绷得很紧。`,
      );
    }
    onFlipToSelf(true);
  }

  return (
    <section className="cp-card cp-stack cp-ws-flat-card" aria-label="先降温，再对自己说">
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">先降温，再对自己说</h3>
          <p className="cp-help">
            情绪上头时不急着讲道理，先让身体慢下来，再把对好朋友的温和留给自己。
          </p>
        </div>
        {guideTrigger ? (
          <div className="cp-ws-panel-head-actions">{guideTrigger}</div>
        ) : null}
      </div>

      {guideDrawer}

      {/* Emotion Temperature Slider */}
      <div className="cp-field">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="up-temp">
            此刻情绪温度
          </label>
          <strong className="cp-referee-vol-readout cp-tabular">
            <SpringNumberTicker value={upTemp} suffix=" / 10" />
          </strong>
        </div>
        <input
          id="up-temp"
          type="range"
          min={0}
          max={10}
          step={1}
          value={upTemp}
          className="cp-range"
          onChange={(e) => onChangeUpTemp(Number(e.target.value))}
        />
        <div className="cp-row-between cp-help">
          <span>0 平稳</span>
          <span>5 有点绷紧</span>
          <span>8–10 先着陆暂停</span>
        </div>
      </div>

      {/* Automatic 1-Minute Grounding Pause Card when Temp >= 8 (Zero illustrations, high-stress safe) */}
      {upTemp >= 8 && (
        <div className="cp-exp-boundary-note" role="status" aria-live="polite">
          <div className="cp-row-between">
            <strong>1 分钟着陆暂停卡（此刻 {upTemp} / 10）</strong>
            <span className="cp-help cp-tabular cp-cool-ground-timer">
              {groundLeft > 0 ? `剩余 ${groundLeft} 秒` : "已完成 1 分钟着陆"}
            </span>
          </div>
          <p className="cp-experiment-boundary-copy">
            此刻先不必写字或分析对错。把双脚踩实地面，看看房间里 3 样安静的物件，跟着下面计时停住 1 分钟。
          </p>
          <div className="cp-row">
            <button
              type="button"
              className="cp-btn cp-btn-warm cp-btn-sm"
              onClick={() => {
                if (groundLeft === 0) setGroundLeft(60);
                setGroundRunning((prev) => !prev);
              }}
            >
              {groundRunning ? "暂停着陆" : groundLeft === 0 ? "再着陆 1 分钟" : "开始 1 分钟着陆"}
            </button>
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-btn-sm"
              onClick={() => triggerQuickCardModal({ group: "heat" })}
            >
              打开 3 秒急救卡
            </button>
            <AppLink className="cp-btn cp-btn-ghost is-risk cp-btn-sm" to="/emergency">
              紧急求助
            </AppLink>
          </div>
        </div>
      )}

      {/* Interactive Minimalist Vector Human Silhouette for Body Tension Spots (Flat hairline section) */}
      <div className="cp-field cp-cool-body-section">
        <span className="cp-label">点出身体此刻最紧绷的位置（可直接在轮廓上点选）</span>
        <div className="cp-body-map-wrap">
          <svg
            viewBox="0 0 152 210"
            className="cp-body-svg"
            role="group"
            aria-label="极简人体轮廓紧绷点选图"
          >
            {/* Minimalist celadon-ink outline silhouette */}
            <circle cx="76" cy="30" r="16" fill="var(--cp-surface)" stroke="var(--cp-control)" strokeWidth="1.6" />
            <path
              d="M68 46 L68 58 Q50 62 42 78 L34 128 Q33 136 40 137 Q46 137 49 128 L55 92 L55 196 Q55 202 62 202 L68 202 L72 152 L80 152 L84 202 L90 202 Q97 202 97 196 L97 92 L103 128 Q106 137 112 137 Q119 136 118 128 L110 78 Q102 62 84 58 L84 46"
              fill="var(--cp-surface)"
              stroke="var(--cp-control)"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />

            {/* Interactive Hotspots: 胸口 / 喉咙 / 胃 / 肩颈 */}
            {BODY_HOTSPOTS.map((spot) => {
              const active = bodyParts.includes(spot.label);
              return (
                <g
                  key={spot.id}
                  className="cp-body-hotspot"
                  role="button"
                  tabIndex={0}
                  aria-label={`${spot.label}（${active ? "已选中" : "点击选中"}）`}
                  aria-pressed={active}
                  onClick={() => onToggleBodyPart(spot.label)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onToggleBodyPart(spot.label);
                    }
                  }}
                >
                  <circle
                    className="cp-body-ring"
                    cx={spot.cx}
                    cy={spot.cy}
                    r={active ? 15 : 12}
                    fill={active ? "var(--cp-body-active)" : "var(--cp-body-idle)"}
                    stroke={active ? "var(--cp-primary)" : "transparent"}
                    strokeWidth="1.2"
                  />
                  <circle
                    className="cp-body-dot"
                    cx={spot.cx}
                    cy={spot.cy}
                    r={active ? 6.5 : 5}
                    fill={active ? "var(--cp-primary)" : "var(--cp-surface)"}
                    stroke="var(--cp-primary)"
                    strokeWidth="1.8"
                  />
                </g>
              );
            })}
          </svg>

          <div className="cp-stack-sm">
            <p className="cp-help">
              点击轮廓上的圆点或下方按钮，标注身体发紧的位置：
            </p>
            <div className="cp-pills" role="group" aria-label="身体紧绷部位选择">
              {BODY_HOTSPOTS.map((spot) => {
                const active = bodyParts.includes(spot.label);
                return (
                  <button
                    key={spot.id}
                    type="button"
                    className={`cp-pill${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => onToggleBodyPart(spot.label)}
                  >
                    {spot.label}
                  </button>
                );
              })}
            </div>
            <span className="cp-help">
              {bodyParts.length > 0
                ? `已注意到：${bodyParts.join("、")}`
                : "也可以不选，直接跟着下面呼吸 30 秒"}
            </span>
          </div>
        </div>
      </div>

      {/* Dynamic Particle Breathing Orb (Hidden when temp >= 8 to prevent dual-timer conflict & enforce zero-particle safety lock) */}
      {upTemp < 8 ? (
        <div className="cp-breath-stage">
          <BreathingCeladonOrb
            compact
            stage={breathPhase.orbStage}
            label={`${breathLeft}s`}
            cueText={breathPhase.label}
            running={breathRunning}
          />
          <div className="cp-stack-sm cp-cool-breath-copy">
            <strong>30 秒呼吸引导（{breathPhase.sub}）</strong>
            <p className="cp-help">
              吸气 4 秒让青瓷光环轻轻胀开，呼气 6 秒让光环舒缓收拢，肩膀顺着呼气松下来。
            </p>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => {
                  if (breathLeft === 0) setBreathLeft(30);
                  setBreathRunning((prev) => !prev);
                }}
              >
                {breathRunning ? "暂停呼吸" : breathLeft === 0 ? "再做 30 秒" : "开始 30 秒呼吸"}
              </button>
              {breathLeft < 30 && (
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => {
                    setBreathRunning(false);
                    setBreathLeft(30);
                  }}
                >
                  重置
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* MSC 3-Step Self-Compassion Flip Card (Friend Perspective -> 3-Sentence Self-Compassion) */}
      <div className="cp-stack-sm">
        <div className="cp-row-between">
          <div className="cp-stack-xs">
            <strong className="cp-cool-msc-heading">自我关怀三步练习</strong>
            <span className="cp-help">先对好朋友说一句温和安慰，再翻到背面写成送给自己的三句话</span>
          </div>
          <button
            type="button"
            className="cp-btn cp-btn-ghost cp-btn-sm"
            onClick={() => (flippedToSelf ? onFlipToSelf(false) : handleTriggerFlipToSelf())}
          >
            {flippedToSelf ? "翻回好朋友视角" : "翻到自我关怀三步"}
          </button>
        </div>

        <div className="cp-flip-scene">
          <div className={`cp-flip-inner${flippedToSelf ? " is-flipped" : ""}`}>
            {/* FRONT FACE: Comforting a close friend */}
            <div className="cp-flip-face cp-flip-face--front" aria-hidden={flippedToSelf}>
              <div className="cp-row-between">
                <strong className="cp-referee-zone-title">
                  如果好朋友遇到这件事，我会怎么安慰对方？
                </strong>
                <span className="cp-help">对朋友说往往更容易温和</span>
              </div>

              <div className="cp-pills" role="group" aria-label="安慰好朋友参考句">
                {FRIEND_PRESET_OPTIONS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`cp-pill${friendText === preset.text ? " is-active" : ""}`}
                    aria-pressed={friendText === preset.text}
                    disabled={flippedToSelf}
                    onClick={() => onChangeFriendText(preset.text)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                id="friend-comfort"
                disabled={flippedToSelf}
                className="cp-textarea cp-cool-textarea"
                value={friendText}
                onChange={(e) => onChangeFriendText(e.target.value)}
                placeholder="写一句你会对好朋友说的安慰话"
              />

              <div className="cp-row-between">
                <span className="cp-help">写好后点右侧按钮，把这句话带入正念自我关怀三步</span>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary cp-btn-sm"
                  onClick={handleTriggerFlipToSelf}
                  disabled={flippedToSelf}
                >
                  翻看背面送给自己 ↻
                </button>
              </div>
            </div>

            {/* BACK FACE: MSC 3-Step Self-Compassion Trilogy */}
            <div className="cp-flip-face cp-flip-face--back" aria-hidden={!flippedToSelf}>
              <div className="cp-row-between">
                <strong className="cp-cool-msc-back-title">
                  正念自我关怀三步（保存后自动同步记录）
                </strong>
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => onFlipToSelf(false)}
                  disabled={!flippedToSelf}
                >
                  翻回正面修改
                </button>
              </div>

              <div className="cp-cool-msc-step">
                <label className="cp-label cp-cool-msc-label" htmlFor="up-card-notice">
                  <span className="cp-cool-step-index cp-tabular">01</span>
                  <span>正念觉察：如实看见此刻的难受</span>
                </label>
                <input
                  id="up-card-notice"
                  disabled={!flippedToSelf}
                  type="text"
                  className="cp-input"
                  value={selfNotice}
                  onChange={(e) => onChangeSelfNotice(e.target.value)}
                  placeholder="例如：刚才我真的很累，胸口一下子绷紧了"
                />
              </div>

              <div className="cp-cool-msc-step">
                <label className="cp-label cp-cool-msc-label" htmlFor="up-card-common">
                  <span className="cp-cool-step-index cp-tabular">02</span>
                  <span>共通人性：提醒自己不是只有我这样</span>
                </label>
                <div className="cp-pills" role="group" aria-label="共通人性快捷参考">
                  {COMMON_HUMANITY_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={!flippedToSelf}
                      className={`cp-pill${selfCommon.trim() === preset.text ? " is-active" : ""}`}
                      aria-pressed={selfCommon.trim() === preset.text}
                      onClick={() => onChangeSelfCommon(preset.text)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  id="up-card-common"
                  disabled={!flippedToSelf}
                  type="text"
                  className="cp-input"
                  value={selfCommon}
                  onChange={(e) => onChangeSelfCommon(e.target.value)}
                />
              </div>

              <div className="cp-cool-msc-step">
                <label className="cp-label cp-cool-msc-label" htmlFor="up-card-kind">
                  <span className="cp-cool-step-index cp-tabular">03</span>
                  <span>自我善待：把安慰朋友的话稳稳留给自己</span>
                </label>
                <textarea
                  id="up-card-kind"
                  disabled={!flippedToSelf}
                  className="cp-textarea cp-cool-textarea-sm"
                  value={selfKind}
                  onChange={(e) => onChangeSelfKind(e.target.value)}
                  placeholder="按你自己的语气再顺一句"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Matching Perfectionism Evidence Card Bridge */}
      <div className="cp-ws-card-bridge">
        <span className="cp-help">降温后配套练习卡</span>
        <AppLink
          className="cp-btn cp-btn-outline cp-btn-sm cp-ws-bridge-link"
          to="/companion/training?card_id=pp_conflict_repair_3step"
        >
          发火降温后三句话温和修复不求孩子哄 →
        </AppLink>
      </div>
    </section>
  );
}
