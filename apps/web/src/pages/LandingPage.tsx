// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import { useState } from "react";
import { QuickCardModal } from "../components/QuickCardModal";
import { SiteFooter, SiteHeader } from "../components/WebUi";
import "../styles/companion.css";

const examples = [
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
    step: "从 48 组急话换法里挑一句顺口的，今晚试一次。",
  },
];

const questions = [
  [
    "第一次打开，先点哪里最省力？",
    "如果此刻正紧绷或自责，可以直接点“松动完美”进入交互工坊，或免登录打开 3 秒急救卡稳住呼吸；平静下来后，再按自己的节奏看知识卡或记一件小事。",
  ],
  [
    "网页端和微信小程序有什么不同？",
    "双端完整同步：均支持 6 张急救卡、情绪温度计、记一件事与实时反馈、84 张练习卡、64 张双版知识卡、19 篇陪伴故事、186 句说法与 48 组换法、5 门短课及个人复盘。网页端支持双栏交互工坊，大屏体验更从容。",
  ],
  [
    "这里的练习和测评能用来诊断吗？",
    "不能。全部练习、测评与反馈仅用于自我观察、情绪调节与亲子沟通参考，不替代心理咨询、医学诊断或危机干预。",
  ],
  [
    "如何了解数据使用与安全边界？",
    "参与测评或记录前可阅读隐私与知情说明；如遇自伤、家庭暴力或儿童安全风险，可随时进入永久免费的安全支持页获取专业热线指引。",
  ],
];

const directEntries = [
  ["01", "/companion/topic", "松动完美 · 专题交互工坊", "自我价值饼图、内在裁判调音台、微瑕实验、先降温再写与气话翻卡。"],
  ["02", "/companion", "家长安心陪伴工作台", "情绪温度滑轨、今日一小步、记一件事与 84 张练习卡。"],
  ["03", "/companion/library", "内容库 · 知识卡与说法速查", "64 张双版知识卡、19 篇陪伴故事、186 句场景说法与 48 组气话换法。"],
  ["04", "/companion/courses", "5 门主题短课与引导书写", "分步理解情绪反应，配合低负担课后书写练习。"],
  ["05", "/assessment", "家长支持性测评", "配合说明短片，从日常互动出发梳理自己的压力与回应线索。"],
  ["06", "/emergency", "安全支持（永久免费）", "身体着陆引导与 24 小时公益心理援助热线指引。"],
];

export function LandingPage() {
  const [scene, setScene] = useState(0);
  const [quickOpen, setQuickOpen] = useState(false);
  const example = examples[scene];

  return (
    <div className="lp-page">
      <SiteHeader home />

      <main className="lp-container">
        <section className="lp-hero" id="home" aria-label="安心陪伴首页">
          <div className="lp-hero-grid">
            <div>
              <span className="cp-kicker">家长情绪与亲子陪伴支持</span>
              <h1 className="lp-hero-title">
                保留用心，
                <br />
                也别忘了照顾自己。
              </h1>
              <p className="lp-hero-sub">
                不必一次读完很多道理。先从「松动完美」动手交互开始，或在情绪上来时打开 3 秒急救，把每一次紧绷变成一次能落地的轻练习。
              </p>
              <div className="lp-actions">
                <a className="cp-btn cp-btn-primary" href="/companion/topic">
                  进入松动完美体验
                </a>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  onClick={() => setQuickOpen(true)}
                >
                  3 秒急救
                </button>
                <a className="cp-btn cp-btn-ghost" href="/companion">
                  进入今日工作台
                </a>
              </div>
            </div>

            <section className="lp-preview-card" aria-label="情境示例">
              <div className="cp-row-between">
                <strong style={{ fontSize: "0.96rem" }}>一次紧绷，如何松动一点</strong>
                <div className="cp-row" role="group" aria-label="切换示例情境">
                  {examples.map((item, index) => (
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

              <blockquote className="cp-quote-serif">{example.event}</blockquote>

              <div className="cp-stack-sm">
                <p className="cp-help" style={{ color: "var(--cp-primary)" }}>
                  当下感受：{example.moods.join(" · ")}
                </p>
                <p style={{ margin: 0, fontSize: "0.94rem", color: "var(--cp-ink)" }}>
                  {example.feedback}
                </p>
                <div className="cp-spine-note">
                  <div className="cp-spine-rail" aria-hidden="true">
                    <span className="cp-spine-joint" />
                    <span className="cp-spine-line" />
                  </div>
                  <div className="cp-spine-body">
                    <span className="cp-kicker" style={{ marginBottom: 0 }}>可以试的一小步</span>
                    <span style={{ fontSize: "0.92rem", color: "var(--cp-ink-soft)" }}>{example.step}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </section>

        <section className="lp-section" id="usage" aria-label="双端内容与直达入口">
          <div className="cp-row-between">
            <div>
              <h2 className="lp-section-title">双端同步，按需直达</h2>
              <p className="cp-help" style={{ marginTop: 4 }}>
                84 张练习卡 · 64 张双版知识卡 · 19 篇陪伴故事 · 186 句场景说法与 48 组气话换法
              </p>
            </div>
            <a className="cp-btn cp-btn-outline cp-btn-sm" href="/companion/library">
              浏览内容库
            </a>
          </div>

          <div className="lp-entry-grid">
            {directEntries.map(([num, href, title, copy]) => (
              <a href={href} key={href} className="lp-entry-row">
                <div className="cp-stack-sm" style={{ gap: 4 }}>
                  <div className="cp-row" style={{ gap: 10 }}>
                    <span className="lp-entry-num">{num}</span>
                    <strong style={{ fontSize: "1rem", fontWeight: 600 }}>{title}</strong>
                  </div>
                  <span className="cp-help">{copy}</span>
                </div>
                <span className="cp-help" aria-hidden="true">进入</span>
              </a>
            ))}
          </div>
        </section>

        <section className="lp-section" id="faq" aria-label="常见问题">
          <div className="cp-grid-2">
            <div>
              <h2 className="lp-section-title">开始之前，你可能想了解</h2>
              <p className="cp-help" style={{ marginTop: 8 }}>
                所有反馈与练习卡仅作情绪觉察与日常沟通参考，不替代心理咨询、医学诊断或危机干预。
              </p>
              <div className="cp-row" style={{ marginTop: 18 }}>
                <a className="cp-text-link" href="/privacy">隐私与数据说明</a>
                <a className="cp-text-link" href="/about-study">研究参与说明</a>
                <a className="cp-text-link" href="/student">学生支持性画像</a>
              </div>
            </div>

            <div>
              {questions.map(([question, answer], index) => (
                <details key={question} className="lp-faq-item" open={index === 0 || undefined}>
                  <summary>{question}</summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <QuickCardModal open={quickOpen} onClose={() => setQuickOpen(false)} />
      <SiteFooter />
    </div>
  );
}
