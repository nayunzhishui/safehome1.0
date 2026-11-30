// Author: Antigravity | Date: 2026-11-24 | Tool created by Antigravity
import React, { useEffect, useState } from "react";
import { AppLink } from "../../router";
import "../../styles/companion.css";

interface GroundingStep {
  count: number;
  title: string;
  prompt: string;
}

const GROUNDING_STEPS: readonly GroundingStep[] = [
  { count: 5, title: "看见 5 样东西", prompt: "慢慢环顾四周，说出你现在看到的 5 样具体物品（比如：杯子、窗框、灯光）。" },
  { count: 4, title: "触摸 4 个真实物品", prompt: "用手真实地碰一碰身边的 4 样东西，感受桌面、衣料或椅背的温度与质感。" },
  { count: 3, title: "听见 3 个声音", prompt: "安静听几秒，分辨出此刻耳边的 3 种声音，不急着评价好不好听。" },
  { count: 2, title: "留意 2 个身体感觉", prompt: "感觉双脚踩在地面上的重量，或肩背靠在椅子上的支撑感。" },
  { count: 1, title: "做 1 次慢呼吸，联系现实中的人", prompt: "慢慢呼出一口气，然后给一位可信任的家人、朋友或下方专业热线打一个电话。" },
];

interface HotlineItem {
  name: string;
  number: string;
  dial: string;
  hours: string;
  description: string;
}

const EMERGENCY_HOTLINES: readonly HotlineItem[] = [
  {
    name: "全国统一心理援助热线",
    number: "12356",
    dial: "12356",
    hours: "24 小时 · 公益免费",
    description: "国家卫生健康委统一心理援助热线，提供情绪危机疏导与专业转介指引。",
  },
  {
    name: "希望 24 热线（生命教育与危机干预）",
    number: "400-161-9995",
    dial: "4001619995",
    hours: "24 小时 · 全国可拨",
    description: "面向情绪极度低落、绝望或需要紧急陪伴倾听的人士。",
  },
  {
    name: "紧急报警 / 医疗急救",
    number: "110 / 120",
    dial: "110",
    hours: "24 小时 · 即时响应",
    description: "如果你或孩子此刻存在即时人身伤害或生命危险，请先离开冲突现场，直接拨打 110 或 120，或前往最近医院急诊。",
  },
  {
    name: "12355 青少年服务台",
    number: "12355",
    dial: "12355",
    hours: "公益服务",
    description: "提供亲子关系、未成年人心理疏导与法律权益保护咨询。",
  },
  {
    name: "12338 妇联维权与家庭支持热线",
    number: "12338",
    dial: "12338",
    hours: "公益服务",
    description: "涉及家庭暴力、儿童保护或家庭权益求助时可直接拨打。",
  },
];

const SAFETY_STEPS: readonly string[] = [
  "先离开可能造成伤害的物品、高处或激烈冲突的房间。",
  "联系现实中能及时回应你的人（家人、朋友、同事、邻居），不要独自硬撑。",
  "情况紧急时请先离开冲突现场，直接拨打当地 110 / 120 / 12356，或前往线下医院急诊与专业心理机构。",
  "如果涉及孩子的安全，请优先联系学校老师、监护人或当地未成年人保护机构。",
];

export function EmergencySupportPage() {
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [copiedNumber, setCopiedNumber] = useState("");
  const [breathOn, setBreathOn] = useState(false);
  const [breathTick, setBreathTick] = useState(0);

  useEffect(() => {
    if (!breathOn) return;
    const timer = window.setInterval(() => {
      setBreathTick((t) => (t + 1) % 14);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [breathOn]);

  const breathStage = breathTick < 4 ? "inhale" : breathTick < 8 ? "hold" : "exhale";
  const breathLabel =
    breathStage === "inhale"
      ? `吸气 ${4 - breathTick}s`
      : breathStage === "hold"
        ? `停顿 ${8 - breathTick}s`
        : `慢呼 ${14 - breathTick}s`;

  const toggleStep = (count: number) => {
    setCheckedSteps((prev) =>
      prev.includes(count) ? prev.filter((item) => item !== count) : [...prev, count],
    );
  };

  const handleCopy = (num: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(num).then(
        () => {
          setCopiedNumber(num);
          window.setTimeout(() => setCopiedNumber(""), 2500);
        },
        () => {},
      );
    }
  };

  return (
    <div className="cp-standalone">
      <div className="cp-standalone-inner">
        {/* Top Navigation Bar */}
        <header className="cp-row-between">
          <div>
            <span className="cp-kicker cp-kicker-warm">永久免费 · 免登录直达</span>
            <h1 style={{ margin: "4px 0 0", fontSize: "1.45rem" }}>紧急支持与当下着陆引导</h1>
          </div>
          <div className="cp-row">
            <AppLink to="/companion" className="cp-btn cp-btn-secondary cp-btn-sm">
              返回陪伴工作台
            </AppLink>
            <AppLink to="/" className="cp-btn cp-btn-outline cp-btn-sm">
              回到首页
            </AppLink>
          </div>
        </header>

        {/* Explicit Non-Crisis-Intervention Boundary Statement */}
        <section className="cp-banner-safety" role="alert">
          <h3>请先保护好自己和孩子：本系统不是紧急危机干预服务</h3>
          <p>
            安心陪伴是一个日常情绪自我观察与亲子沟通练习工具，<strong>无法替代线下医疗诊断、心理治疗或紧急危机救援</strong>。
            如果你此刻感到快要失控、出现伤害自己或伤害他人的念头，或孩子面临现实安全风险，请先停止填写任何表格，先离开冲突现场，直接联系现实中的可信赖亲友或拨打下方 24 小时公益求助电话。
          </p>
        </section>

        {/* National 24h Mental Health & Emergency Hotlines */}
        <section className="cp-card cp-stack" aria-labelledby="hotlines-heading">
          <div>
            <h2 id="hotlines-heading" className="cp-card-title">
              全国 24 小时心理援助热线与紧急求助电话
            </h2>
            <p className="cp-card-subtitle">
              你不需要一个人扛过最难熬的时刻，随时可以拨打以下正规公益热线。
            </p>
          </div>
          <div className="cp-grid-2">
            {EMERGENCY_HOTLINES.map((item) => (
              <div key={item.name} className="cp-card-soft cp-stack-sm">
                <div className="cp-row-between">
                  <strong>{item.name}</strong>
                  <span className="cp-badge cp-badge-green">{item.hours}</span>
                </div>
                <div style={{ fontSize: "1.32rem", fontWeight: 800, color: "var(--cp-green-deep)" }}>
                  {item.number}
                </div>
                <p className="cp-help" style={{ color: "var(--cp-ink-soft)" }}>
                  {item.description}
                </p>
                <div className="cp-row" style={{ marginTop: 4 }}>
                  <a href={`tel:${item.dial}`} className="cp-btn cp-btn-primary cp-btn-sm">
                    拨打 {item.dial}
                  </a>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    onClick={() => handleCopy(item.number)}
                  >
                    {copiedNumber === item.number ? "已复制号码" : "复制号码"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Interactive 5-4-3-2-1 Sensory Grounding Walkthrough */}
        <section className="cp-card cp-stack" aria-labelledby="grounding-heading">
          <div className="cp-row-between">
            <div>
              <span className="cp-kicker">5-4-3-2-1 感官着陆练习</span>
              <h2 id="grounding-heading" className="cp-card-title">
                帮大脑从强烈情绪里慢慢回到此刻的房间
              </h2>
              <p className="cp-card-subtitle">
                按自己的速度，每做完一步就轻轻勾选一下（已完成 {checkedSteps.length} / 5 步）。
              </p>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() => {
                setBreathOn((v) => !v);
                setBreathTick(0);
              }}
            >
              {breathOn ? "关闭呼吸节拍" : "开启 4-4-6 呼吸节拍"}
            </button>
          </div>

          {breathOn && (
            <div className="cp-card-tint cp-stack-sm" style={{ textAlign: "center" }}>
              <div className={`cp-breath-ring is-${breathStage}`} aria-live="polite">
                {breathLabel}
              </div>
              <p className="cp-help">跟着圆圈慢慢吸气 4 秒、轻停 4 秒、缓缓呼气 6 秒。</p>
            </div>
          )}

          <div className="cp-stack-sm">
            {GROUNDING_STEPS.map((step) => {
              const done = checkedSteps.includes(step.count);
              return (
                <label
                  key={step.count}
                  className={`cp-step-item${done ? " is-current" : ""}`}
                  style={{ cursor: "pointer" }}
                >
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={() => toggleStep(step.count)}
                    style={{ width: 20, height: 20, marginTop: 4, accentColor: "var(--cp-green-deep)" }}
                  />
                  <div>
                    <strong>
                      {step.count} · {step.title}
                    </strong>
                    <p className="cp-help" style={{ marginTop: 4, color: "var(--cp-ink-soft)" }}>
                      {step.prompt}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>

          {checkedSteps.length === 5 && (
            <div className="cp-banner cp-banner-info" role="status">
              你已经陪自己走完了这 5 步感官着陆。接下来可以先喝一口温水，或给信任的人发一条消息。
            </div>
          )}
        </section>

        {/* Practical Safety Steps */}
        <section className="cp-card cp-stack-sm" aria-labelledby="safety-steps-heading">
          <h2 id="safety-steps-heading" className="cp-card-title">
            现实中的四步安全行动
          </h2>
          <ol className="cp-step-list">
            {SAFETY_STEPS.map((text, idx) => (
              <li key={idx} className="cp-step-item">
                <span className="cp-step-num">{idx + 1}</span>
                <span>{text}</span>
              </li>
            ))}
          </ol>
          <div className="cp-row" style={{ marginTop: 8 }}>
            <AppLink to="/companion/supervision" className="cp-btn cp-btn-outline cp-btn-sm">
              情绪平复后，提交非紧急人工督导留言
            </AppLink>
          </div>
        </section>
      </div>
    </div>
  );
}
