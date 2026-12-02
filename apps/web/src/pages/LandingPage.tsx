// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处融合版首页：以 11.25 原版青瓷米纸编辑部版式与温和语调为底子，
// 融合阶段三 SPA 路由、无障碍单主地标、5 秒分诊与压力图谱样张直达入口、统一「心安处」品牌与安全热线口径。
import { useState } from "react";
import { QuickCardModal } from "../components/QuickCardModal";
import { SiteFooter, SiteHeader, type SiteStaffLink } from "../components/WebUi";
import { AppLink } from "../router";
import "../styles/companion.css";

const STAFF_LINK: SiteStaffLink = { href: "/dashboard", label: "研究者平台" };

const EXAMPLES = [
  {
    label: "睡前自责",
    event: "晚上催作业没忍住发了火，关上门后脑子里反复冒出“我怎么又失控了”。",
    moods: ["自责", "疲惫"],
    feedback: "想把孩子带好是珍贵的用心，让人累垮的往往是把这一次失控和“我不够好”绑在了一起。",
    step: "把耳边的苛责声音调小两格，先给今晚累了的自己留一句缓和的话。",
  },
  {
    label: "作业拖延",
    event: "晚饭后催了几次作业，孩子说“等一下”，我越来越着急，声音也抬高了。",
    moods: ["着急", "无奈"],
    feedback: "着急和催促连在了一起。先留意胸口发紧的感觉，停三秒，再换一句具体的小请求。",
    step: "用 3 秒急救卡先稳住呼吸，再试一句气话换法。",
  },
  {
    label: "手机冲突",
    event: "约好的手机时间到了，孩子还不肯放下，我连催三次，气氛立刻僵住。",
    moods: ["生气", "担心"],
    feedback: "守住约定需要力气，情绪顶上来时直接讲道理最容易吵起来，可以先给彼此留出一个台阶。",
    step: "从 80 组气话换法里挑一句顺口的，今晚试一次。",
  },
] as const;

const QUESTIONS: ReadonlyArray<readonly [string, string]> = [
  [
    "第一次打开，先点哪里最省力？",
    "如果此刻正紧绷或自责，可以直接点「松动完美」进入交互工坊，或免登录打开 3 秒急救卡稳住呼吸；平静下来后，再按自己的节奏看知识卡或记一件小事。",
  ],
  [
    "网页端和微信小程序有什么不同？",
    "心安处双端同步：均支持 6 张急救卡、情绪温度计、记一件事与实时反馈、84 张练习卡、64 张双版知识卡、19 篇陪伴故事、250 句场景说法与 80 组气话换法、5 门短课及个人复盘。网页端支持双栏交互工坊，大屏体验更从容。",
  ],
  [
    "这里的练习和测评能用来诊断吗？",
    "不能。心安处的全部练习、测评与反馈仅用于自我观察、情绪调节与亲子沟通参考，不替代心理咨询、医学诊断或危机干预。",
  ],
  [
    "如何了解数据使用与安全边界？",
    "参与测评或记录前可阅读隐私与知情说明；如遇自伤、家庭暴力或儿童安全风险，可随时进入永久免费的紧急求助页直达 12356 / 120 / 110 / 12338 官方热线。",
  ],
];

interface DirectEntry {
  num: string;
  href: string;
  title: string;
  copy: string;
  tone?: "risk";
}

const DIRECT_ENTRIES: readonly DirectEntry[] = [
  {
    num: "01",
    href: "/companion/topic",
    title: "松动完美 · 专题交互工坊",
    copy: "自我价值饼图、内在裁判调音台、微瑕实验、先降温再写与气话翻卡。",
  },
  {
    num: "02",
    href: "/companion",
    title: "心安处家长陪伴工作台",
    copy: "情绪温度滑轨、今日一小步、记一件事与 84 张练习卡。",
  },
  {
    num: "03",
    href: "/companion/library",
    title: "内容库 · 知识卡与说法速查",
    copy: "64 张双版知识卡、19 篇陪伴故事、250 句场景说法与 80 组气话换法。",
  },
  {
    num: "04",
    href: "/companion/courses",
    title: "5 门主题短课与引导书写",
    copy: "分步理解情绪反应，配合低负担课后书写练习。",
  },
  {
    num: "05",
    href: "/assessment",
    title: "家长支持性测评",
    copy: "配合说明短片，从日常互动出发梳理自己的压力与回应线索。",
  },
  {
    num: "06",
    href: "/h5/triage",
    title: "5 秒 7 簇分诊体验",
    copy: "选眼下最耗神的画面与紧绷分，即刻拿今晚 3 分钟微动作。",
  },
  {
    num: "07",
    href: "/h5/checkout",
    title: "个人养育压力模式图谱样张",
    copy: "查看近 14 天耗电时段与五维压力结构样张。",
  },
  {
    num: "08",
    href: "/emergency",
    title: "免费紧急求助（永久免费）",
    copy: "60 秒着陆步骤与 12356 / 120 / 110 / 12338 官方热线。",
    tone: "risk",
  },
];

function FaqChevron() {
  return (
    <span className="lp-faq-chevron" aria-hidden="true">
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
  );
}

export function LandingPage() {
  const [scene, setScene] = useState(0);
  const [quickOpen, setQuickOpen] = useState(false);
  const example = EXAMPLES[scene] || EXAMPLES[0];

  return (
    <div className="lp-page">
      <SiteHeader home staffLink={STAFF_LINK} />

      <main className="lp-container" id="main-content">
        <section className="lp-hero" id="home" aria-labelledby="lp-hero-heading">
          <div className="lp-hero-grid">
            <div>
              <span className="cp-kicker">心安处 · 家长情绪稳态与亲子陪伴支持</span>
              <h1 id="lp-hero-heading" className="lp-hero-title">
                保留用心，
                <br />
                也别忘了照顾自己。
              </h1>
              <p className="lp-hero-sub">
                不必一次读完很多道理。先从「松动完美」动手交互开始，或在情绪上来时打开 3 秒急救，把每一次紧绷变成一次能落地的轻练习。
              </p>
              <div className="lp-actions">
                <AppLink className="cp-btn cp-btn-primary" to="/companion/topic">
                  进入松动完美体验
                </AppLink>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  onClick={() => setQuickOpen(true)}
                >
                  3 秒急救
                </button>
                <AppLink className="cp-btn cp-btn-ghost" to="/companion">
                  进入今日工作台
                </AppLink>
              </div>
            </div>

            <section className="lp-preview-card" aria-label="情境示例">
              <div className="cp-row-between">
                <strong className="lp-preview-title">一次紧绷，如何松动一点</strong>
                <div className="cp-row" role="group" aria-label="切换示例情境">
                  {EXAMPLES.map((item, index) => (
                    <button
                      type="button"
                      key={item.label}
                      className={`cp-pill${scene === index ? " is-active" : ""}`}
                      aria-pressed={scene === index}
                      onClick={() => setScene(index)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="cp-stack-sm" aria-live="polite">
                <blockquote className="cp-quote-serif">{example.event}</blockquote>

                <p className="cp-help lp-preview-moods">
                  当下感受：{example.moods.join(" · ")}
                </p>
                <p className="lp-preview-feedback">{example.feedback}</p>
                <div className="cp-spine-note">
                  <div className="cp-spine-rail" aria-hidden="true">
                    <span className="cp-spine-joint" />
                    <span className="cp-spine-line" />
                  </div>
                  <div className="cp-spine-body">
                    <span className="cp-kicker lp-kicker-tight">可以试的一小步</span>
                    <span className="lp-preview-step">{example.step}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </section>

        <section className="lp-section" id="usage" aria-labelledby="lp-usage-heading">
          <div className="cp-row-between">
            <div>
              <h2 id="lp-usage-heading" className="lp-section-title">
                双端同步，按需直达
              </h2>
              <p className="cp-help lp-section-meta">
                84 张练习卡 · 64 张双版知识卡 · 19 篇陪伴故事 · 250 句场景说法与 80 组气话换法
              </p>
            </div>
            <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion/library">
              浏览内容库
            </AppLink>
          </div>

          <div className="lp-entry-grid">
            {DIRECT_ENTRIES.map((entry) => (
              <AppLink
                to={entry.href}
                key={entry.href}
                className={`lp-entry-row${entry.tone === "risk" ? " is-risk" : ""}`}
              >
                <div className="lp-entry-body">
                  <div className="lp-entry-head">
                    <span className="lp-entry-num">{entry.num}</span>
                    <strong className="lp-entry-title">{entry.title}</strong>
                  </div>
                  <span className="cp-help">{entry.copy}</span>
                </div>
                <span className="cp-help lp-entry-arrow" aria-hidden="true">
                  进入
                </span>
              </AppLink>
            ))}
          </div>
        </section>

        <section className="lp-section" id="faq" aria-labelledby="lp-faq-heading">
          <div className="cp-grid-2">
            <div>
              <h2 id="lp-faq-heading" className="lp-section-title">
                开始之前，你可能想了解
              </h2>
              <p className="cp-help lp-faq-sub">
                所有反馈与练习卡仅作情绪觉察与日常沟通参考，不替代心理咨询、医学诊断或危机干预。
              </p>
              <div className="cp-row lp-faq-links">
                <AppLink className="cp-text-link" to="/privacy">
                  隐私与数据说明
                </AppLink>
                <AppLink className="cp-text-link" to="/about-study">
                  研究参与说明
                </AppLink>
                <AppLink className="cp-text-link" to="/student">
                  学生支持性画像
                </AppLink>
                <AppLink className="cp-text-link" to="/dashboard">
                  研究者平台
                </AppLink>
              </div>
            </div>

            <div>
              {QUESTIONS.map(([question, answer], index) => (
                <details key={question} className="lp-faq-item" open={index === 0 || undefined}>
                  <summary>
                    <span>{question}</span>
                    <FaqChevron />
                  </summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <QuickCardModal open={quickOpen} onClose={() => setQuickOpen(false)} />
      <SiteFooter staffLink={STAFF_LINK} />
    </div>
  );
}
