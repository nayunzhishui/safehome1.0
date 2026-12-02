// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React from "react";

export const SAFE_EXPERIMENTS = [
  {
    id: "wechat",
    label: "微信消息只检查一遍就发",
    defaultWorry: "漏了个字，对方会觉得我不靠谱。",
  },
  {
    id: "livingroom",
    label: "客厅留一点乱，今晚先不收完",
    defaultWorry: "家里不整齐，看着就像我把生活搞砸了。",
  },
  {
    id: "meal",
    label: "便当或晚饭不摆盘，简单做两样",
    defaultWorry: "家人会觉得我今天敷衍、没照顾好大家。",
  },
  {
    id: "stain",
    label: "衣服上留一点小污渍，不反复擦",
    defaultWorry: "别人看见会觉得我邋遢。",
  },
] as const;

export interface MicroExperimentWorkshopProps {
  expId: string;
  onSelectExperiment: (id: string, defaultWorry: string) => void;
  worryScale: number;
  onChangeWorryScale: (value: number) => void;
  actualScale: number | null;
  onChangeActualScale: (value: number | null) => void;
  worryText: string;
  actualText: string;
}

export function MicroExperimentWorkshop({
  expId,
  onSelectExperiment,
  worryScale,
  onChangeWorryScale,
  actualScale,
  onChangeActualScale,
  worryText,
  actualText,
}: MicroExperimentWorkshopProps) {
  return (
    <section className="cp-card cp-stack" aria-label="微瑕小实验对照尺">
      <div>
        <h3 className="cp-card-title">选一件安全的低后果小事</h3>
        <p className="cp-help">
          只挑一件留一点小瑕疵、也不会伤害安全或承诺的日常小事，安静对照「担心」与「实际」。
        </p>
      </div>

      {/* Safe Low-Consequence Checklist */}
      <div className="cp-stack-sm" role="group" aria-label="安全低后果清单">
        {SAFE_EXPERIMENTS.map((item) => {
          const active = expId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              className={`cp-quick-card-btn${active ? " is-active" : ""}`}
              onClick={() => onSelectExperiment(item.id, item.defaultWorry)}
            >
              <strong>{item.label}</strong>
              <span>常见担心：{item.defaultWorry}</span>
            </button>
          );
        })}
      </div>

      {/* Warm Safety Boundary Red-Line Card */}
      <div className="cp-banner cp-banner-warn" role="note" aria-label="安全边界红线提示">
        <strong>安全边界：这些不拿来做微瑕实验</strong>
        <p className="cp-experiment-boundary-copy">
          孩子的安全、按时接送、医疗与基本照护、答应孩子的重要约定以及重要考试，一律不在微瑕实验范围内。
        </p>
      </div>

      {/* Pre-Experiment Worry Scale (0-10) */}
      <div className="cp-field">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="worry-scale">
            事前：有多担心会出事（0–10）
          </label>
          <span className="cp-help cp-experiment-scale-val">
            担心 {worryScale} / 10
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
          <span>0 · 几乎不担心</span>
          <span>5 · 心里发毛</span>
          <span>10 · 觉得肯定出事</span>
        </div>
      </div>

      {/* Post-Experiment Actual Scale (0-10) */}
      <div className="cp-field">
        <div className="cp-row-between">
          <label className="cp-label" htmlFor="actual-scale">
            事后：实际有多糟（0–10，做完或回想后拖动）
          </label>
          <div className="cp-row cp-row-tight">
            <span className="cp-help cp-experiment-actual-val">
              {actualScale === null ? "尚未标记" : `实际 ${actualScale} / 10`}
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
          <span>0 · 没出什么事</span>
          <span>5 · 有点小尴尬但能应付</span>
          <span>10 · 很糟糕</span>
        </div>
      </div>

      {/* Minimalist Two-Line Comparison (Quiet small-text delta, zero big scorecards) */}
      <div className="cp-compare-rows" aria-label="担心与实际极简两行对照">
        <div className="cp-row-between">
          <span className="cp-help cp-compare-title">
            两行对照
          </span>
          <span className="cp-help cp-compare-delta">
            {actualScale !== null
              ? `担心 ${worryScale} → 实际 ${actualScale}`
              : `担心 ${worryScale} → 实际待体验`}
          </span>
        </div>
        <div className="cp-compare-row">
          <span className="cp-help">担心会发生</span>
          <span className="cp-compare-value">
            {worryText.trim() || "在右侧写下一句此刻最担心的预测"}
          </span>
        </div>
        <div className="cp-compare-row">
          <span className="cp-help cp-compare-label-actual">
            实际发生了
          </span>
          <span className="cp-compare-value">
            {actualText.trim() || "试做完回来补写这一行即可"}
          </span>
        </div>
      </div>
    </section>
  );
}
