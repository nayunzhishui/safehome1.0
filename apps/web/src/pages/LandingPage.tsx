// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 5 屏公信力与轻 2B 官网（W5-02 · DEF-09 / DEF-28）。
// 参考 Apple Health / Calm / NHS Every Mind Matters / Stripe Editorial 留白秩序与青瓷米纸编辑部气质：
// 100% --cp-* CSS 变量，0 原始色值，0 渐变，0 非浮层大投影，0 禁用营销词，0 后台/研究者入口与内部码露出。
import React, { useEffect, useState } from "react";
import { SiteHeader } from "../components/WebUi";
import { AppLink } from "../router";
import {
  DEFAULT_TRIAGE_CLUSTERS,
  NON_MEDICAL_DISCLAIMER,
  trackH5Event,
} from "../services/domains/h5FlowApi";
import "../styles/companion.css";

const BREATH_TOTAL_SECONDS = 60;
const BREATH_CYCLE_SECONDS = 10; // 4 秒吸气 + 6 秒呼气

const CREDIBILITY_METRICS = [
  {
    value: "629",
    unit: "条",
    label: "零断链研究证据底座",
    detail: "每一张微动作卡与科普知识卡均有明确研究依据与文献口径，不靠空泛鸡汤。",
  },
  {
    value: "0",
    unit: "次",
    label: "高危与冷却期商业露出",
    detail: "情绪高紧绷或安全确认期间，系统静默屏蔽全部付费元件，只留免费支持。",
  },
  {
    value: "7",
    unit: "天",
    label: "冷静期自助注销保障",
    detail: "遵循隐私最小化原则，支持随时查看、导出或发起自助注销，绝不出售数据。",
  },
  {
    value: "4",
    unit: "条",
    label: "永久免费官方求助热线",
    detail: "12356 / 120 / 110 / 12338 免登录直达拨打，不设任何门槛或前置注册。",
  },
] as const;

const RESEARCH_METHOD_STEPS = [
  {
    num: "01",
    title: "高频育儿场景穷举",
    detail:
      "36 个互斥日常消耗画面，覆盖作业、早晨出门、睡前手机、亲子沟通、家校群、家庭分工与情绪自责。",
  },
  {
    num: "02",
    title: "双算法生态聚类",
    detail:
      "经层次聚类与 K-Means 交叉验证提取 7 大高频表层场景簇（跨算法一致性 ARI = 0.9084），浓缩为首页 5 秒免打字入口。",
  },
  {
    num: "03",
    title: "五维非诊断压力线索",
    detail:
      "经正交主成分分析（累计方差解释率 79.24%）展开 5 项养育压力线索，用于 3/7 次《个人养育压力模式图谱》，严守不合并临床总分、不给父母贴类型标签。",
  },
  {
    num: "04",
    title: "三层递进交付闭环",
    detail:
      "依托 629 条零断链资料库（含 84 张训练卡、64 张知识卡、250 句说法、80 组急话换法、19 篇陪伴故事及配套研究证据等），按“5 秒分诊 3 分钟微动作 → 3/7 次模式图谱 → 4 周《松动完美》工坊”递进呈现。",
  },
] as const;

const COOPERATION_BOUNDARIES = [
  "不绑定人工个案指导或心理咨询，严守家庭自助微练习与专业医疗的清晰边界。",
  "绝不向学校、社区或家长社群合作方回传任何家长个人记录、分诊分数或自评数据。",
  "全部兑换账号同等享有永久免费高危外部转介（12356 / 120 / 110 / 12338）与 7 天冷静期自助注销权。",
] as const;

const FOOTER_LINKS: ReadonlyArray<readonly [string, string]> = [
  ["/h5/triage", "5 秒分诊体验"],
  ["/companion/topic", "松动完美工坊"],
  ["/companion/library", "科普精读"],
  ["/privacy", "隐私中心"],
  ["/emergency", "免费紧急求助"],
];

function LineCheckIcon() {
  return (
    <svg
      className="lp-line-icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 12.5l4.2 4.2L19 7.5" />
    </svg>
  );
}

function LineArrowIcon() {
  return (
    <svg
      className="lp-line-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  );
}

export function LandingPage() {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [heroTension, setHeroTension] = useState(6);
  const [breathRunning, setBreathRunning] = useState(false);
  const [breathCompleted, setBreathCompleted] = useState(false);
  const [breathSecondsLeft, setBreathSecondsLeft] = useState(BREATH_TOTAL_SECONDS);

  const activeCluster = DEFAULT_TRIAGE_CLUSTERS[selectedIndex] || DEFAULT_TRIAGE_CLUSTERS[0];

  useEffect(() => {
    void trackH5Event("landing_view", { target_type: "page", target_id: "landing_web", channel: "web" });
  }, []);

  useEffect(() => {
    if (!breathRunning) return;
    const timer = window.setInterval(() => {
      setBreathSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [breathRunning]);

  useEffect(() => {
    if (breathRunning && breathSecondsLeft === 0) {
      setBreathRunning(false);
      setBreathCompleted(true);
      setBreathSecondsLeft(BREATH_TOTAL_SECONDS);
    }
  }, [breathRunning, breathSecondsLeft]);

  const elapsed = BREATH_TOTAL_SECONDS - breathSecondsLeft;
  const phaseSec = elapsed % BREATH_CYCLE_SECONDS;
  const isInhale = phaseSec < 4;
  const breathPhaseLabel = breathRunning
    ? isInhale
      ? `慢慢吸气（${4 - phaseSec} 秒）`
      : `轻轻呼气（${BREATH_CYCLE_SECONDS - phaseSec} 秒）`
    : breathCompleted
      ? "已完成 60 秒呼气，可以继续下面三步"
      : "吸气 4 秒 · 缓慢呼气 6 秒";
  const breathBarPercent = breathRunning
    ? isInhale
      ? Math.round(((phaseSec + 1) / 4) * 100)
      : Math.round(((BREATH_CYCLE_SECONDS - phaseSec) / 6) * 100)
    : 36;

  function handleSelectCluster(index: number) {
    setSelectedIndex(index);
    setBreathRunning(false);
    setBreathCompleted(false);
    setBreathSecondsLeft(BREATH_TOTAL_SECONDS);
  }

  function handleClusterKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        nextIndex = (index + 1) % DEFAULT_TRIAGE_CLUSTERS.length;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        nextIndex = (index - 1 + DEFAULT_TRIAGE_CLUSTERS.length) % DEFAULT_TRIAGE_CLUSTERS.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = DEFAULT_TRIAGE_CLUSTERS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    handleSelectCluster(nextIndex);
    document.getElementById(`lp-cluster-tab-${DEFAULT_TRIAGE_CLUSTERS[nextIndex].cluster_id}`)?.focus();
  }

  function handleJumpToDemo(event: React.MouseEvent<HTMLAnchorElement>) {
    const target = document.getElementById("triage-demo");
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="lp-page">
      <SiteHeader home />

      <main className="lp-main" id="main-content">
        {/* ==================== 第 1 屏：5 秒定位区（非对称黄金比例 1.1fr / 0.9fr） ==================== */}
        <section className="lp-screen lp-screen--hero" id="home" aria-labelledby="lp-hero-heading">
          <div className="lp-container">
            <div className="lp-hero-grid">
              <div className="lp-hero-copy">
                <p className="lp-eyebrow">心安处 · 家庭情绪稳态与亲子轻练习</p>
                <h1 id="lp-hero-heading" className="lp-hero-title">
                  情绪快顶不住的今晚，
                  <br />
                  先给自己三分钟。
                </h1>
                <p className="lp-hero-lead">
                  不必先读长篇育儿道理，也不必填冗长问卷。选一个眼下最耗神的家庭画面，拿到今晚就能落地的
                  3 分钟微动作，把紧绷慢慢放下来。
                </p>
                <div className="lp-hero-actions">
                  <a className="cp-btn cp-btn-primary" href="#triage-demo" onClick={handleJumpToDemo}>
                    10 秒免登录体验 7 簇分诊
                  </a>
                  <AppLink className="cp-btn cp-btn-secondary" to="/companion/topic">
                    进入松动完美工坊
                  </AppLink>
                </div>
                <p className="lp-hero-footnote">
                  免登录即可体验分诊与科普精读 · 遇到紧急危险可随时打开{" "}
                  <AppLink className="lp-inline-link" to="/emergency">
                    永久免费紧急求助
                  </AppLink>
                </p>
              </div>

              {/* 右侧：精致「心安处 · 此刻」微交互手机预览框 + 微信小程序诚实访问卡 */}
              <aside className="lp-showcase" aria-label="心安处微信小程序预览与访问指引">
                <div className="lp-phone-frame">
                  <div className="lp-phone-bar">
                    <span className="lp-phone-brand">心安处 · 此刻</span>
                    <span className="lp-phone-tag">5 秒 2 步分诊</span>
                  </div>
                  <div className="lp-phone-body">
                    <div className="lp-phone-step">
                      <span className="lp-num">01</span>
                      <span className="lp-phone-step-label">选一个最贴近眼下的画面</span>
                    </div>
                    <div className="lp-phone-chips" role="group" aria-label="点选切换此刻预览场景">
                      {DEFAULT_TRIAGE_CLUSTERS.slice(0, 4).map((cluster, idx) => {
                        const isSelected = idx === selectedIndex;
                        return (
                          <button
                            key={cluster.cluster_id}
                            type="button"
                            className={`lp-phone-chip${isSelected ? " is-active" : ""}`}
                            aria-pressed={isSelected}
                            onClick={() => handleSelectCluster(idx)}
                          >
                            {cluster.button_label}
                          </button>
                        );
                      })}
                    </div>
                    {selectedIndex >= 4 && (
                      <p className="lp-phone-extra-note">当前预览：{activeCluster.button_label}</p>
                    )}
                    <div className="lp-phone-step">
                      <span className="lp-num">02</span>
                      <span className="lp-phone-step-label">滑一下此刻紧绷分</span>
                      <span className="lp-phone-score">{heroTension} / 10</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={1}
                      value={heroTension}
                      onChange={(e) => setHeroTension(Number(e.target.value))}
                      aria-label="体验此刻紧绷分（0 到 10 分）"
                      className="lp-phone-range"
                    />
                    <div className={`lp-phone-result${heroTension >= 8 ? " is-high" : ""}`}>
                      <span className="lp-phone-result-kicker">
                        {heroTension >= 8 ? "此刻紧绷分偏高 · 先稳住身体" : "今晚这一张 3 分钟微卡"}
                      </span>
                      <strong>{heroTension >= 8 ? "先做 60 秒 4-6 呼气着陆" : activeCluster.micro_title}</strong>
                      <p>
                        {heroTension >= 8
                          ? "不急着讲道理或立刻处理问题，把呼吸放慢后再决定要不要进入今晚的微练习。"
                          : activeCluster.normalize_line}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="lp-miniapp-card">
                  <div className="lp-miniapp-copy">
                    <strong>微信搜一搜「心安处」进入小程序</strong>
                    <p>
                      在微信小程序记录日常分诊、情绪温度与个人养育压力线索。
                    </p>
                    <AppLink className="lp-text-cta" to="/h5/triage">
                      先在网页体验完整移动分诊
                      <LineArrowIcon />
                    </AppLink>
                  </div>
                </div>
              </aside>
            </div>
          </div>
        </section>

        {/* ==================== 第 2 屏：7 簇免登录 10 秒微试玩（杂志编辑部左右分栏） ==================== */}
        <section className="lp-screen" id="triage-demo" aria-labelledby="lp-demo-heading">
          <div className="lp-container">
            <header className="lp-section-head">
              <span className="lp-eyebrow">10 秒免登录微试玩</span>
              <h2 id="lp-demo-heading" className="lp-section-title">
                此刻哪件事最耗神？点选看今晚的 3 分钟微动作
              </h2>
              <p className="lp-section-sub">
                覆盖 7 个最常见的高频育儿耗神时刻。不用打字，也不用登录，先感受一次具体、做得到的轻缓落地。
              </p>
            </header>

            <div className="lp-demo-split">
              <div className="lp-cluster-list" role="tablist" aria-label="选择 7 个高频育儿场景">
                {DEFAULT_TRIAGE_CLUSTERS.map((cluster, index) => {
                  const isActive = index === selectedIndex;
                  return (
                    <button
                      key={cluster.cluster_id}
                      type="button"
                      role="tab"
                      id={`lp-cluster-tab-${cluster.cluster_id}`}
                      aria-controls="lp-demo-tabpanel"
                      aria-selected={isActive}
                      tabIndex={isActive ? 0 : -1}
                      className={`lp-cluster-row${isActive ? " is-active" : ""}`}
                      onClick={() => handleSelectCluster(index)}
                      onKeyDown={(event) => handleClusterKeyDown(event, index)}
                    >
                      <span className="lp-num">{cluster.index_label}</span>
                      <span className="lp-cluster-name">{cluster.button_label}</span>
                      <span className="lp-cluster-arrow" aria-hidden="true">
                        <LineArrowIcon />
                      </span>
                    </button>
                  );
                })}
              </div>

              <article
                className="lp-demo-card"
                id="lp-demo-tabpanel"
                role="tabpanel"
                aria-labelledby={`lp-cluster-tab-${activeCluster.cluster_id}`}
                aria-live="polite"
              >
                <div className="lp-demo-card-top">
                  <span className="lp-demo-scene">{activeCluster.button_label}</span>
                  <span className="lp-demo-duration">约 3 分钟 · 5 格轻练习</span>
                </div>

                <blockquote className="lp-demo-empathy">「{activeCluster.normalize_line}」</blockquote>

                <div className="lp-demo-head">
                  <h3>{activeCluster.micro_title}</h3>
                  <p>{activeCluster.why_short}</p>
                </div>

                {/* 60 秒纯文本水平节拍呼吸条 */}
                <div className="lp-breath-box">
                  <div className="lp-breath-top">
                    <div>
                      <span className="lp-breath-label">先让身体缓下来 · 60 秒呼气节拍</span>
                      <strong className="lp-breath-phase">{breathPhaseLabel}</strong>
                    </div>
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary cp-btn-sm"
                      onClick={() => {
                        if (breathRunning) {
                          setBreathRunning(false);
                        } else {
                          setBreathCompleted(false);
                          setBreathSecondsLeft(BREATH_TOTAL_SECONDS);
                          setBreathRunning(true);
                        }
                      }}
                    >
                      {breathRunning ? `暂停（剩 ${breathSecondsLeft} 秒）` : "试着呼吸 60 秒"}
                    </button>
                  </div>
                  <div className="lp-breath-track" aria-hidden="true">
                    <span className="lp-breath-fill" style={{ width: `${breathBarPercent}%` }} />
                  </div>
                </div>

                {/* 3 步动手微动作 */}
                <ol className="lp-step-list">
                  {activeCluster.steps.map((step, idx) => (
                    <li key={step} className="lp-step-row">
                      <span className="lp-num">{`0${idx + 1}`}</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>

                {/* 孩子没回应/摆冷脸的退路 */}
                <div className="lp-cold-fallback">
                  <span className="lp-cold-label">孩子没回应时的退路</span>
                  <p>{activeCluster.cold_fallback}</p>
                </div>

                <div className="lp-demo-actions">
                  <AppLink
                    className="cp-btn cp-btn-primary"
                    to={`/h5/triage?cluster=${encodeURIComponent(activeCluster.library_cluster)}`}
                  >
                    进入完整 5 秒分诊（含紧绷分）
                  </AppLink>
                  <AppLink
                    className="cp-btn cp-btn-outline"
                    to={`/companion/library?cluster=${encodeURIComponent(activeCluster.library_cluster)}`}
                  >
                    看同场景科普精读
                  </AppLink>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* ==================== 第 3 屏：循证、诚实同步与隐私安全背书（4 列细线矩阵） ==================== */}
        <section className="lp-screen" id="trust" aria-labelledby="lp-trust-heading">
          <div className="lp-container">
            <header className="lp-section-head">
              <span className="lp-eyebrow">循证底座与安全承诺</span>
              <h2 id="lp-trust-heading" className="lp-section-title">
                不制造焦虑，也不掩盖产品边界
              </h2>
              <p className="lp-section-sub">
                所有练习均源于经审校的心理学与家庭沟通证据，数据归属透明可控，高危时刻优先保障真实世界求助。
              </p>
            </header>

            <div className="lp-metric-matrix">
              {CREDIBILITY_METRICS.map((item) => (
                <div key={item.label} className="lp-metric-cell">
                  <div className="lp-metric-figure">
                    <span className="lp-metric-number">{item.value}</span>
                    <span className="lp-metric-unit">{item.unit}</span>
                  </div>
                  <h3 className="lp-metric-label">{item.label}</h3>
                  <p className="lp-metric-detail">{item.detail}</p>
                </div>
              ))}
            </div>

            <details className="lp-method-details">
              <summary className="lp-method-summary">
                <div className="lp-method-summary-copy">
                  <span className="lp-method-kicker">研究与内容架构</span>
                  <span className="lp-method-title">查看循证研究方法与构建路径</span>
                </div>
                <span className="lp-method-chevron" aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    focusable="false"
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </span>
              </summary>
              <div className="lp-method-body">
                <ol className="lp-method-grid">
                  {RESEARCH_METHOD_STEPS.map((item) => (
                    <li key={item.num} className="lp-method-cell">
                      <div className="lp-method-cell-head">
                        <span className="lp-num">{item.num}</span>
                        <h3>{item.title}</h3>
                      </div>
                      <p>{item.detail}</p>
                    </li>
                  ))}
                </ol>
                <p className="lp-method-footnote">
                  以上研究框架用于指导家庭日常情绪稳态与沟通轻练习的循证结构化交付，持续接受专业审校，不构成医学诊断或临床疗效承诺。
                </p>
              </div>
            </details>

            <div className="lp-trust-notes">
              <div className="lp-trust-note">
                <h3>诚实双端同步口径</h3>
                <p>
                  日常 5 秒分诊、情绪温度计与微动作记录在微信小程序「心安处」完成；网页端提供「松动完美」大屏交互工坊（登录后与小程序双端云同步）、静态科普精读与免登录急救支持。
                </p>
              </div>
              <div className="lp-trust-note">
                <h3>永久免费高危转介与非医疗声明</h3>
                <p>
                  {NON_MEDICAL_DISCLAIMER} 遇到自伤、家庭暴力或儿童安全风险时，请随时直达免费官方求助页，绝不在高危或冷却期展示任何付费内容。
                </p>
                <div className="lp-trust-links">
                  <AppLink className="lp-text-cta lp-text-cta--risk" to="/emergency">
                    打开免费紧急求助（12356 / 120 / 110 / 12338）
                    <LineArrowIcon />
                  </AppLink>
                  <AppLink className="lp-text-cta" to="/privacy">
                    前往隐私中心查看数据权利
                    <LineArrowIcon />
                  </AppLink>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ==================== 第 4 屏：轻 2B 校家社 / 家长成长社群合作（双栏高定规格卡） ==================== */}
        <section className="lp-screen" id="cooperation" aria-labelledby="lp-b2b-heading">
          <div className="lp-container">
            <header className="lp-section-head">
              <span className="lp-eyebrow">校家社与家长社群合作</span>
              <h2 id="lp-b2b-heading" className="lp-section-title">
                面向学校、社区与家长社群的标准化轻交付
              </h2>
              <p className="lp-section-sub">
                适合中小学家长课堂、社区家庭教育指导站及家长成长社群，即领即用，零隐私回传负担。
              </p>
            </header>

            <div className="lp-b2b-card">
              <div className="lp-b2b-col">
                <span className="lp-eyebrow">标准化合作规格</span>
                <div className="lp-b2b-specs">
                  <div className="lp-b2b-spec">
                    <strong className="lp-b2b-num">100–500 份</strong>
                    <span>标准化批量兑换码（按批次发放，家长自行扫码兑换）</span>
                  </div>
                  <div className="lp-b2b-spec">
                    <strong className="lp-b2b-num">45 分钟</strong>
                    <span>线上家长减压实操讲座（聚焦作业、睡前与自我苛责松动）</span>
                  </div>
                </div>
                <p className="lp-b2b-text">
                  无需校方或社群部署独立后台，也不增加班主任日常统计负担；发放后即可让家长按各自节奏在微信端自主使用。
                </p>
              </div>

              <div className="lp-b2b-col lp-b2b-col--right">
                <span className="lp-eyebrow">合作边界与隐私承诺</span>
                <ul className="lp-check-list">
                  {COOPERATION_BOUNDARIES.map((line) => (
                    <li key={line}>
                      <LineCheckIcon />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>

                <details className="lp-b2b-details">
                  <summary>
                    查看合作对接流程与联系口径
                    <span className="lp-b2b-chevron" aria-hidden="true">
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        focusable="false"
                      >
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </span>
                  </summary>
                  <div className="lp-b2b-steps">
                    <p>
                      <span className="lp-num">01</span> 确定批次份数（100–500 份）与家长讲座时段。
                    </p>
                    <p>
                      <span className="lp-num">02</span> 确认《非医疗支持与家长隐私不回传说明》合作口径。
                    </p>
                    <p>
                      <span className="lp-num">03</span> 获取标准化批量兑换码包、45 分钟讲座大纲及家长端引导页。
                    </p>
                    <p className="lp-b2b-contact">
                      合作洽谈请通过「心安处」官方公众号菜单「校家社合作」联系（机构对接通道筹备中，不接收任何家长个人隐私记录）。
                    </p>
                  </div>
                </details>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ==================== 第 5 屏：清爽公网页脚（彻底清零后台/研究者入口） ==================== */}
      <footer className="lp-footer" aria-label="心安处公网页脚">
        <div className="lp-container lp-footer-inner">
          <div className="lp-footer-top">
            <div className="lp-footer-brand">
              <strong>心安处</strong>
              <p>家庭情绪稳态与亲子轻练习</p>
            </div>
            <nav className="lp-footer-nav" aria-label="公网功能导航">
              {FOOTER_LINKS.map(([href, label]) => (
                <AppLink key={href} to={href} className={href === "/emergency" ? "is-risk" : undefined}>
                  {label}
                </AppLink>
              ))}
            </nav>
          </div>
          <p className="lp-footer-disclaimer">{NON_MEDICAL_DISCLAIMER}</p>
        </div>
      </footer>
    </div>
  );
}
