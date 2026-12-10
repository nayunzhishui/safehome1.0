// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
// 紧急安全指引（Web / DK-09）：热线目录、四子轨标题/横幅/60 秒步骤与首号排序全部同源读自
// content/unified_risk_triage.json（与小程序 generatedRiskRules.js 同一份规则源），页面内不另写号码。
// 支持 /emergency?subtype=H1|H2|H3|H4（或完整子轨 id），默认 H1；单屏唯一 56px 实心主按钮直拨当前子轨首号；
// 严格保留 4s 吸 / 4s 轻停 / 6s 慢呼（14s 循环）呼吸节拍与底部完整合规免责声明。
import React, { useEffect, useRef, useState } from "react";
import {
  high_risk_subtypes as HIGH_RISK_SUBTYPES,
  legal_and_non_medical_disclaimers as DISCLAIMERS,
  official_hotlines_dk09 as OFFICIAL_HOTLINES,
} from "../../../../../content/unified_risk_triage.json";
import { AppLink, navigate, useLocationState } from "../../router";
import "../../styles/companion.css";

type SubtypeId =
  | "H1_self_harm_parent"
  | "H2_child_crisis_reported"
  | "H3_child_harm_or_dv"
  | "H4_external_safety_threat";

interface HotlineEntry {
  number: string;
  dial: string;
  official_name: string;
  hours: string;
  summary: string;
  outpatient_note?: string;
}

interface SubtypeEntry {
  id: string;
  hotline_order: string[];
  primary_cta_number: string;
  headline: string;
  banner_message: string;
  immediate_steps: string[];
}

const DIRECTORY = OFFICIAL_HOTLINES.directory as Record<string, HotlineEntry>;
const SUBTYPES = HIGH_RISK_SUBTYPES.subtypes as Record<SubtypeId, SubtypeEntry>;

// 切换条短标签（界面文字）；家长自述 H1 在前，便于默认态直达。
const SUBTYPE_TABS: ReadonlyArray<{ id: SubtypeId; short: string; label: string }> = [
  { id: "H1_self_harm_parent", short: "H1", label: "我自己撑不住" },
  { id: "H2_child_crisis_reported", short: "H2", label: "孩子有轻生言行" },
  { id: "H3_child_harm_or_dv", short: "H3", label: "家里有人动手" },
  { id: "H4_external_safety_threat", short: "H4", label: "孩子遭受侵害" },
];

const DEFAULT_SUBTYPE: SubtypeId = "H1_self_harm_parent";

const GROUNDING_STEPS: ReadonlyArray<{ count: number; title: string; prompt: string }> = [
  { count: 5, title: "看见 5 样东西", prompt: "慢慢环顾四周，说出你现在看到的 5 样具体物品（比如：杯子、窗框、灯光）。" },
  { count: 4, title: "触摸 4 个真实物品", prompt: "用手真实地碰一碰身边的 4 样东西，感受桌面、衣料或椅背的温度与质感。" },
  { count: 3, title: "听见 3 个声音", prompt: "安静听几秒，分辨出此刻耳边的 3 种声音，不急着评价好不好听。" },
  { count: 2, title: "留意 2 个身体感觉", prompt: "感觉双脚踩在地面上的重量，或肩背靠在椅子上的支撑感。" },
  { count: 1, title: "做 1 次慢呼吸，联系现实中的人", prompt: "慢慢呼出一口气，然后给一位可信任的家人、朋友或上方官方热线打一个电话。" },
];

function normalizeSubtype(search: string): SubtypeId {
  const raw = (new URLSearchParams(search).get("subtype") || "").trim();
  const upper = raw.toUpperCase();
  const hit = SUBTYPE_TABS.find((tab) => tab.id === raw || tab.short === upper);
  return hit ? hit.id : DEFAULT_SUBTYPE;
}

function orderedHotlines(subtype: SubtypeId): HotlineEntry[] {
  return SUBTYPES[subtype].hotline_order.map((num) => DIRECTORY[num]).filter((item): item is HotlineEntry => Boolean(item));
}

function copyViaTextarea(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  let field: HTMLTextAreaElement | null = null;
  try {
    field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.className = "cp-crisis-clipboard";
    document.body.appendChild(field);
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    if (field && field.parentNode) {
      field.parentNode.removeChild(field);
    }
  }
}

function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof window !== "undefined" && window.isSecureContext) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => copyViaTextarea(text));
  }
  return Promise.resolve(copyViaTextarea(text));
}

export function EmergencySupportPage() {
  const { search } = useLocationState();
  const subtype = normalizeSubtype(search);
  const detail = SUBTYPES[subtype];
  const hotlines = orderedHotlines(subtype);
  const primary = DIRECTORY[detail.primary_cta_number] || hotlines[0];

  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [breathOn, setBreathOn] = useState(false);
  const [breathTick, setBreathTick] = useState(0);

  // 严格保留 4s 吸 / 4s 轻停 / 6s 慢呼（14 秒循环）
  useEffect(() => {
    if (!breathOn) return;
    const timer = window.setInterval(() => setBreathTick((t) => (t + 1) % 14), 1000);
    return () => window.clearInterval(timer);
  }, [breathOn]);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  const showNotice = (text: string) => {
    setNotice(text);
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 3200);
  };

  // 拨号兜底：点拨号的同时复制号码，桌面端或未弹出拨号面板时可直接粘贴。
  const handleDial = (number: string) => {
    void copyText(number).then((ok) => {
      showNotice(ok ? `已复制号码 ${number}，如未弹出拨号可粘贴拨打` : `请直接拨打 ${number}`);
    });
  };

  const handleCopy = (number: string) => {
    void copyText(number).then((ok) => showNotice(ok ? `已复制号码 ${number}` : `请直接拨打 ${number}`));
  };

  const switchSubtype = (next: SubtypeId) => {
    if (next === subtype) return;
    navigate(`/emergency?subtype=${encodeURIComponent(next)}`, { replace: true, preserveScroll: true });
  };

  const handleSubtypeKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const count = SUBTYPE_TABS.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % count;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + count) % count;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    e.preventDefault();
    const nextTab = SUBTYPE_TABS[nextIndex];
    if (!nextTab) return;
    switchSubtype(nextTab.id);
    tabRefs.current[nextIndex]?.focus();
  };

  const toggleStep = (count: number) => {
    setCheckedSteps((prev) => (prev.includes(count) ? prev.filter((item) => item !== count) : [...prev, count]));
  };

  const allGroundingDone = checkedSteps.length === GROUNDING_STEPS.length;
  const breathStage = breathTick < 4 ? "inhale" : breathTick < 8 ? "hold" : "exhale";
  const breathLabel =
    breathStage === "inhale" ? `吸气 ${4 - breathTick}s` : breathStage === "hold" ? `轻停 ${8 - breathTick}s` : `慢呼 ${14 - breathTick}s`;

  const handleSmartBack = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      typeof window !== "undefined" &&
      window.history.length > 1 &&
      document.referrer &&
      document.referrer.startsWith(window.location.origin) &&
      !document.referrer.includes("/emergency")
    ) {
      e.preventDefault();
      window.history.back();
    }
  };

  return (
    <div className="cp-standalone cp-crisis">
      <div className="cp-standalone-inner cp-crisis-inner">
        <header className="cp-crisis-header">
          <h1 className="cp-crisis-title">紧急安全指引</h1>
          <AppLink to="/" className="cp-crisis-back" onClick={handleSmartBack}>
            返回
          </AppLink>
        </header>

        <main id="main-content" className="cp-crisis-main">
          <div className="cp-crisis-switcher">
            <p className="cp-crisis-tabs-hint">选更接近此刻的情况，电话顺序会自动切换</p>
            <div className="cp-crisis-tabs" role="radiogroup" aria-label="现在更接近哪种情况">
              {SUBTYPE_TABS.map((tab, index) => {
                const active = tab.id === subtype;
                return (
                  <button
                    key={tab.id}
                    ref={(node) => {
                      tabRefs.current[index] = node;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    tabIndex={active ? 0 : -1}
                    className={`cp-crisis-tab${active ? " is-active" : ""}`}
                    onClick={() => switchSubtype(tab.id)}
                    onKeyDown={(e) => handleSubtypeKeyDown(e, index)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 暖朱砂安全带 + 56px 主拨号按钮收拢为同一救生视觉组 */}
          <section className="cp-crisis-rescue" role="alert" aria-labelledby="crisis-headline">
            <div className="cp-crisis-band">
              <h2 id="crisis-headline">{detail.headline}</h2>
              <p>{detail.banner_message}</p>
            </div>

            {primary ? (
              <div className="cp-crisis-cta">
                <a
                  href={`tel:${primary.dial}`}
                  className="cp-btn cp-btn-primary cp-crisis-cta-btn"
                  aria-label={`拨打${primary.official_name}，号码 ${primary.number}`}
                  onClick={() => handleDial(primary.number)}
                >
                  <svg
                    className="cp-crisis-phone-icon"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.362 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.338 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
                  </svg>
                  <span>拨打 {primary.number}</span>
                </a>
                <div className="cp-crisis-cta-subrow">
                  <p className="cp-crisis-cta-meta">
                    {primary.official_name}（{primary.hours.replace(/\s*·\s*/g, "，")}）
                  </p>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-crisis-cta-copy"
                    onClick={() => handleCopy(primary.number)}
                  >
                    复制 {primary.number}
                  </button>
                </div>
                <p className="cp-crisis-desktop-hint">点击拨打，桌面端自动复制号码</p>
              </div>
            ) : null}
          </section>

          <section className="cp-card cp-stack" aria-labelledby="crisis-steps-heading">
            <h2 id="crisis-steps-heading" className="cp-card-title">
              接下来 60 秒
            </h2>
            <ol className="cp-crisis-steps">
              {detail.immediate_steps.slice(0, 3).map((text, idx) => (
                <li key={`${subtype}-${idx}`} className="cp-crisis-step">
                  <span className="cp-crisis-step-dot" aria-hidden="true" />
                  <span>{text}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="cp-card cp-stack" aria-labelledby="crisis-hotlines-heading">
            <div>
              <h2 id="crisis-hotlines-heading" className="cp-card-title">
                全部求助电话
              </h2>
              <p className="cp-crisis-note">只列国家官方与法定渠道号码；拨号未弹出时会自动复制号码，可粘贴拨打。</p>
            </div>
            <ul className="cp-crisis-hotlines">
              {hotlines.map((item, idx) => (
                <li key={item.number} className={`cp-crisis-hotline${idx === 0 ? " is-priority" : ""}`}>
                  <div className="cp-crisis-hotline-head">
                    <span className="cp-crisis-hotline-number">{item.number}</span>
                    <div className="cp-crisis-hotline-title-row">
                      <strong>{item.official_name}</strong>
                      {idx === 0 ? <span className="cp-crisis-priority-tag">当前最优先</span> : null}
                    </div>
                  </div>
                  <div className="cp-crisis-hotline-details">
                    <span className="cp-crisis-note">{item.hours.replace(/\s*·\s*/g, "，")}</span>
                    <span className="cp-crisis-note">{item.summary}</span>
                    {item.outpatient_note ? <span className="cp-crisis-note">{item.outpatient_note}</span> : null}
                  </div>
                  <div className="cp-crisis-hotline-actions">
                    <a
                      href={`tel:${item.dial}`}
                      className="cp-btn cp-btn-secondary cp-crisis-hotline-btn"
                      aria-label={`拨打${item.official_name}，号码 ${item.number}`}
                      onClick={() => handleDial(item.number)}
                    >
                      拨打 {item.number}
                    </a>
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-crisis-hotline-btn"
                      onClick={() => handleCopy(item.number)}
                    >
                      复制号码
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="cp-card cp-stack" aria-labelledby="grounding-heading">
            <div className="cp-crisis-ground-head">
              <div className="cp-crisis-ground-intro">
                <h2 id="grounding-heading" className="cp-card-title">
                  等待接通时，做一次 5-4-3-2-1 着陆
                </h2>
                <p className="cp-crisis-note">
                  按自己的速度，每做完一步轻轻勾选（已完成{" "}
                  <span className="cp-crisis-tabular">{checkedSteps.length} / 5</span> 步）。
                </p>
              </div>
              <button
                type="button"
                className={`cp-btn cp-btn-secondary cp-crisis-breath-toggle${breathOn ? " is-active" : ""}`}
                onClick={() => {
                  setBreathOn((v) => !v);
                  setBreathTick(0);
                }}
              >
                {breathOn ? "关闭呼吸节拍" : "开启呼吸节拍"}
              </button>
            </div>

            {breathOn ? (
              <div className="cp-crisis-breath">
                <div className={`cp-breath-ring is-${breathStage}`} aria-live="polite">
                  {breathLabel}
                </div>
                <p className="cp-crisis-note">跟着圆圈慢慢吸气 4 秒、轻停 4 秒、缓缓呼气 6 秒。</p>
              </div>
            ) : null}

            <div className="cp-crisis-ground-list">
              {GROUNDING_STEPS.map((step) => {
                const done = checkedSteps.includes(step.count);
                return (
                  <label key={step.count} className={`cp-crisis-ground${done ? " is-done" : ""}`}>
                    <input
                      type="checkbox"
                      className="cp-crisis-check-input"
                      checked={done}
                      onChange={() => toggleStep(step.count)}
                    />
                    <span className="cp-crisis-checkbox" aria-hidden="true">
                      {done ? (
                        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                          <path
                            d="M3.2 8.4L6.5 11.7L13 4.8"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : null}
                    </span>
                    <span className="cp-crisis-ground-copy">
                      <strong>{step.title}</strong>
                      <span className="cp-crisis-note">{step.prompt}</span>
                    </span>
                  </label>
                );
              })}
            </div>

            {allGroundingDone ? (
              <div className="cp-crisis-ground-done" role="status" aria-live="polite">
                <p>5 步着陆已完成，你已经帮身体稳住了这一分钟。若仍觉得吃力，请随时拨打上方官方求助热线。</p>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-crisis-reset-btn"
                  onClick={() => setCheckedSteps([])}
                >
                  重新勾选
                </button>
              </div>
            ) : null}
          </section>
        </main>

        <footer className="cp-crisis-boundary">
          <p>{DISCLAIMERS.short_banner_copy}</p>
          <details className="cp-crisis-details">
            <summary>查看完整服务边界与安全免责声明</summary>
            <p>{DISCLAIMERS.full_agreement_clause}</p>
          </details>
        </footer>
      </div>

      <div className={`cp-crisis-toast${notice ? " is-visible" : ""}`} role="status" aria-live="polite">
        {notice}
      </div>
    </div>
  );
}
