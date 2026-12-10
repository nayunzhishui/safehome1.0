// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
import React from "react";
import { AppLink } from "../../router";
import { SpringNumberTicker } from "../SpringNumberTicker";

export const SAFE_EXPERIMENTS = [
  {
    id: "homework_neat",
    label: "今晚作业不逐字帮擦重写",
    defaultWorry: "字写得不够工整，老师会觉得家长没认真盯。",
  },
  {
    id: "weekend_blank",
    label: "周末留一小时空白，不安排打卡",
    defaultWorry: "少练这一小时，会被同班孩子拉开差距。",
  },
  {
    id: "meal",
    label: "晚饭或便当不摆盘，简单做两样",
    defaultWorry: "家人会觉得我今天敷衍、没照顾好大家。",
  },
  {
    id: "livingroom",
    label: "客厅留一点乱，今晚先不收完",
    defaultWorry: "家里不整齐，看着就像我把生活搞砸了。",
  },
  {
    id: "wechat",
    label: "家长群接龙晚回半小时，不反复道歉",
    defaultWorry: "回复慢了半拍，老师和家长会觉得我不上心。",
  },
  {
    id: "stain",
    label: "错题留一两道明早再改，今晚准点睡",
    defaultWorry: "今晚不全部订正完，明天上课肯定跟不上。",
  },
] as const;

export interface MicroExperimentWorkshopProps {
  expId: string;
  customExpLabel: string;
  onChangeCustomExpLabel: (value: string) => void;
  onSelectExperiment: (id: string, defaultWorry: string) => void;
  worryScale: number;
  onChangeWorryScale: (value: number) => void;
  actualScale: number | null;
  onChangeActualScale: (value: number | null) => void;
  worryText: string;
  actualText: string;
  recentCustomLabels?: string[];
  guideTrigger?: React.ReactNode;
  guideDrawer?: React.ReactNode;
}

export function MicroExperimentWorkshop({
  expId,
  customExpLabel,
  onChangeCustomExpLabel,
  onSelectExperiment,
  worryScale,
  onChangeWorryScale,
  actualScale,
  onChangeActualScale,
  worryText,
  actualText,
  recentCustomLabels = [],
  guideTrigger,
  guideDrawer,
}: MicroExperimentWorkshopProps) {
  const isCustom = expId === "custom";
  const activePreset = SAFE_EXPERIMENTS.find((item) => item.id === expId);
  const currentExpTitle = isCustom
    ? customExpLabel.trim() || "我自定义的低后果小事"
    : activePreset?.label || SAFE_EXPERIMENTS[0].label;

  const scaleGap = actualScale !== null ? worryScale - actualScale : null;
  const gapSummary =
    scaleGap === null
      ? `事前担心 ${worryScale} / 10，做完后标出实际分值即可对照落差`
      : scaleGap > 0
        ? `实际比最坏预期轻松了 ${scaleGap} 分（担心 ${worryScale} → 实际 ${actualScale}）`
        : scaleGap === 0
          ? `实际与事前担心持平（均在 ${actualScale} / 10）`
          : `这次比想象更费力（担心 ${worryScale} → 实际 ${actualScale}），先照顾好自己`;

  return (
    <section className="cp-card cp-stack cp-ws-flat-card" aria-label="微瑕小实验对照尺">
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">微瑕实验对照尺</h3>
          <p className="cp-help">
            只选留一点小瑕疵也不伤安全与承诺的小事，安静对照「预期最坏」与「实际发生」之间的真实落差。
          </p>
        </div>
        {guideTrigger ? (
          <div className="cp-ws-panel-head-actions">{guideTrigger}</div>
        ) : null}
      </div>

      {guideDrawer}

      {/* Custom Low-Consequence Experiment Input (Flat hairline section, no nested border frame) */}
      <div className={`cp-exp-custom-section${isCustom ? " is-active" : ""}`}>
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="custom-exp-input">
            自己写一件今晚想试的小事（保存后自动同步记录）
          </label>
          {isCustom ? (
            <span className="cp-ws-picked-tag">当前自填</span>
          ) : null}
        </div>
        <div className="cp-row cp-row-tight">
          <input
            id="custom-exp-input"
            type="text"
            maxLength={50}
            className="cp-input"
            value={customExpLabel}
            onFocus={() => {
              if (expId !== "custom") {
                onSelectExperiment("custom", worryText);
              }
            }}
            onChange={(e) => {
              onChangeCustomExpLabel(e.target.value);
              if (expId !== "custom") {
                onSelectExperiment("custom", "");
              }
            }}
            placeholder="例如：今晚不替孩子重理书包，只提醒一次"
          />
          {!isCustom && customExpLabel.trim() ? (
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => onSelectExperiment("custom", worryText)}
            >
              用这件
            </button>
          ) : null}
        </div>
        {recentCustomLabels.length > 0 ? (
          <div className="cp-pills cp-exp-custom-history" role="group" aria-label="曾经自填的小实验">
            {recentCustomLabels.slice(0, 4).map((label) => (
              <button
                key={label}
                type="button"
                className={`cp-pill${isCustom && customExpLabel.trim() === label ? " is-active" : ""}`}
                onClick={() => {
                  onChangeCustomExpLabel(label);
                  onSelectExperiment("custom", worryText);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* 6 Parenting & Daily Reference Examples (Flat hairline 2-col grid, zero border-left) */}
      <div className="cp-stack-xs">
        <span className="cp-help">或者从这 6 件日常参考里直接挑一件</span>
        <div className="cp-exp-preset-grid" role="group" aria-label="安全低后果参考清单">
          {SAFE_EXPERIMENTS.map((item) => {
            const active = expId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                className={`cp-exp-preset-item${active ? " is-active" : ""}`}
                onClick={() => onSelectExperiment(item.id, item.defaultWorry)}
              >
                <div className="cp-row-between">
                  <strong>{item.label}</strong>
                  {active ? <span className="cp-ws-picked-tag">已选用</span> : null}
                </div>
                <span>担心：{item.defaultWorry}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Safety Boundary Red-Line (Flat tinted notice, no double box or left rail) */}
      <div className="cp-exp-boundary-note" role="note" aria-label="安全边界红线提示">
        <strong>安全边界：这些不拿来做微瑕实验</strong>
        <p className="cp-experiment-boundary-copy">
          孩子的安全、按时接送、医疗与基本照护、答应孩子的重要约定以及重要考试，一律不在实验范围内。
        </p>
      </div>

      {/* Pre-Experiment Worry Scale (0-10) */}
      <div className="cp-field cp-exp-scale-section">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="worry-scale">
            事前：有多担心会出事（0–10）
          </label>
          <span className="cp-help cp-experiment-scale-val cp-tabular">
            担心 <SpringNumberTicker value={worryScale} suffix=" / 10" />
          </span>
        </div>
        <input
          id="worry-scale"
          type="range"
          min={0}
          max={10}
          step={1}
          value={worryScale}
          className="cp-range"
          onChange={(e) => onChangeWorryScale(Number(e.target.value))}
        />
        <div className="cp-row-between cp-help">
          <span>0 几乎不担心</span>
          <span>5 心里发毛</span>
          <span>10 觉得肯定出事</span>
        </div>
      </div>

      {/* Post-Experiment Actual Scale (0-10) */}
      <div className="cp-field">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="actual-scale">
            事后：实际有多糟（0–10，做完或回想后拖动）
          </label>
          <div className="cp-row cp-row-tight">
            <span className="cp-help cp-experiment-actual-val cp-tabular">
              {actualScale === null ? (
                "尚未标记"
              ) : (
                <>
                  实际 <SpringNumberTicker value={actualScale} suffix=" / 10" />
                </>
              )}
            </span>
            {actualScale === null ? (
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm cp-experiment-zero-btn"
                onClick={() => onChangeActualScale(0)}
              >
                记为 0 分（没发生）
              </button>
            ) : (
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => onChangeActualScale(null)}
              >
                清除
              </button>
            )}
          </div>
        </div>
        <input
          id="actual-scale"
          type="range"
          min={0}
          max={10}
          step={1}
          value={actualScale ?? 0}
          aria-valuetext={actualScale === null ? "尚未标记" : `${actualScale} 分`}
          className={`cp-range${actualScale === null ? " is-unset" : ""}`}
          onChange={(e) => onChangeActualScale(Number(e.target.value))}
          onPointerUp={(e) => {
            if (actualScale === null) onChangeActualScale(Number(e.currentTarget.value));
          }}
          onClick={(e) => {
            if (actualScale === null) onChangeActualScale(Number(e.currentTarget.value));
          }}
          onKeyDown={(e) => {
            if (actualScale !== null) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onChangeActualScale(Number(e.currentTarget.value));
            } else if (e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "Home") {
              onChangeActualScale(Number(e.currentTarget.value));
            }
          }}
        />
        <div className="cp-row-between cp-help">
          <span>0 没出什么事</span>
          <span>5 有点小尴尬但能应付</span>
          <span>10 很糟糕</span>
        </div>
      </div>

      {/* Behavioral Experiment Highlight: Expected Worst vs Actual Gap */}
      <div className="cp-exp-gap-panel" aria-label="预期最坏与实际发生落差对照">
        <div className="cp-row-between">
          <strong className="cp-compare-title">
            预期最坏 vs 实际发生落差（{currentExpTitle}）
          </strong>
          <span
            className={`cp-exp-gap-badge cp-tabular${
              scaleGap !== null && scaleGap > 0 ? " is-relief" : ""
            }`}
          >
            {scaleGap !== null && scaleGap > 0 ? (
              <>
                比预期轻 <SpringNumberTicker value={scaleGap} suffix=" 分" />
              </>
            ) : actualScale !== null ? (
              `担心 ${worryScale} → 实际 ${actualScale}`
            ) : (
              `担心 ${worryScale} → 待体验`
            )}
          </span>
        </div>

        <p className="cp-help cp-tabular">{gapSummary}</p>

        {/* Visual Dual-Meter Gap Bar */}
        <div className="cp-exp-gap-bars" aria-hidden="true">
          <div className="cp-exp-gap-meter">
            <span className="cp-exp-gap-meter-label">预期最坏</span>
            <div className="cp-exp-gap-track">
              <div
                className="cp-exp-gap-fill is-worry"
                style={{ width: `${Math.max(4, worryScale * 10)}%` }}
              />
            </div>
            <span className="cp-exp-gap-meter-num cp-tabular">{worryScale}</span>
          </div>
          <div className="cp-exp-gap-meter">
            <span className="cp-exp-gap-meter-label is-actual">实际发生</span>
            <div className="cp-exp-gap-track">
              <div
                className={`cp-exp-gap-fill is-actual${actualScale === null ? " is-unset" : ""}`}
                style={{ width: `${actualScale === null ? 0 : Math.max(4, actualScale * 10)}%` }}
              />
            </div>
            <span className="cp-exp-gap-meter-num cp-tabular">
              {actualScale === null ? "—" : actualScale}
            </span>
          </div>
        </div>

        <div className="cp-exp-gap-grid">
          <div className="cp-exp-gap-col is-worry">
            <span className="cp-exp-gap-col-label">事前担心的最坏结果</span>
            <p className="cp-compare-value">
              {worryText.trim() || "在右侧写下一句此刻最担心的预测"}
            </p>
          </div>
          <div className="cp-exp-gap-col is-actual">
            <span className="cp-exp-gap-col-label is-actual">事后实际发生了</span>
            <p className="cp-compare-value">
              {actualText.trim() || "试做完回来补写这一行，看看落差有多大"}
            </p>
          </div>
        </div>
      </div>

      {/* Matching Perfectionism Evidence Card Bridges */}
      <div className="cp-ws-card-bridge">
        <span className="cp-help">配套循证练习卡</span>
        <div className="cp-row cp-row-tight">
          <AppLink
            className="cp-btn cp-btn-outline cp-btn-sm cp-ws-bridge-link"
            to="/companion/training?card_id=pp_safe_micro_experiment"
          >
            挑一件绝对安全的小事做微瑕实验 →
          </AppLink>
          <AppLink
            className="cp-btn cp-btn-ghost cp-btn-sm cp-ws-bridge-link"
            to="/companion/training?card_id=pp_error_three_layers"
          >
            把育儿小失误拆成三层 →
          </AppLink>
        </div>
      </div>
    </section>
  );
}
