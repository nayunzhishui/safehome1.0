// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处首页（P4-05）：首屏精简减负 + 定制实景意象 + 此刻状态轻交互卡 +
// 克制的苹果式 Sticky 3 步滚动叙事 + 精选图文专题与测评入口；全量遵循 prefers-reduced-motion 与 DESIGN.md。
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { QuickCardModal } from "../components/QuickCardModal";
import { SiteFooter, SiteHeader, type SiteStaffLink } from "../components/WebUi";
import { AppLink } from "../router";
import "../styles/companion.css";

const STAFF_LINK: SiteStaffLink = { href: "/dashboard", label: "研究者平台" };

type MoodId =
  | "anxious"
  | "drained"
  | "guilt"
  | "angry"
  | "hurt"
  | "worried"
  | "helpless"
  | "tight";

interface MoodChip {
  id: MoodId;
  label: string;
  tone: "warm" | "cool" | "deep";
}

const MOOD_CHIPS: readonly MoodChip[] = [
  { id: "anxious", label: "着急", tone: "warm" },
  { id: "angry", label: "生气", tone: "warm" },
  { id: "tight", label: "胸口发紧", tone: "warm" },
  { id: "guilt", label: "自责", tone: "deep" },
  { id: "drained", label: "心累", tone: "cool" },
  { id: "worried", label: "担心", tone: "cool" },
  { id: "hurt", label: "委屈", tone: "deep" },
  { id: "helpless", label: "无力", tone: "cool" },
];

type SceneId = "homework" | "phone" | "guilt" | "talk" | "load";

interface ScenePreset {
  id: SceneId;
  label: string;
  cluster: string;
  defaultNote: string;
}

const SCENE_PRESETS: readonly ScenePreset[] = [
  { id: "homework", label: "催作业", cluster: "homework", defaultNote: "作业拖到很晚还没动笔，越催越僵。" },
  { id: "phone", label: "手机拉扯", cluster: "bedtime", defaultNote: "约好的时间到了还不肯放下手机。" },
  { id: "guilt", label: "吼完自责", cluster: "guilt", defaultNote: "刚才没忍住拔高了嗓门，现在心里发堵。" },
  { id: "talk", label: "顶嘴关门", cluster: "talk", defaultNote: "一开口就顶嘴或直接回房关上门。" },
  { id: "load", label: "两头操心", cluster: "load", defaultNote: "工作家务和带娃全压在身上，快撑不住了。" },
];

interface LiveGuidance {
  key: string;
  heading: string;
  reflection: string;
  stepTitle: string;
  stepBody: string;
  ctaLabel: string;
  ctaTo?: string;
  openQuick?: boolean;
  secondaryLabel: string;
  secondaryTo: string;
}

function buildLiveGuidance(
  moods: readonly MoodId[],
  sceneId: SceneId,
  note: string,
): LiveGuidance {
  const cleanNote = note.trim();
  const hasHighHeat =
    moods.includes("angry") ||
    moods.includes("tight") ||
    /气死|炸|崩溃|发抖|控制不住|想打|掀桌/.test(cleanNote);
  const hasSelfBlame =
    moods.includes("guilt") ||
    sceneId === "guilt" ||
    /后悔|不够好|失控|差劲|不是好妈妈|吼/.test(cleanNote);
  const hasOverload =
    moods.includes("drained") ||
    moods.includes("helpless") ||
    sceneId === "load" ||
    /好累|撑不住|没人帮|一个人|耗竭/.test(cleanNote);
  const moodNames = moods
    .map((id) => MOOD_CHIPS.find((m) => m.id === id)?.label || "")
    .filter(Boolean);
  const moodSummary = moodNames.length ? moodNames.join("、") : "紧绷";

  if (hasHighHeat && !hasSelfBlame) {
    return {
      key: `heat-${sceneId}-${moods.join("-")}`,
      heading: `先稳住此刻的${moodSummary}`,
      reflection:
        "火气正顶在嗓子眼时，哪怕道理完全对，讲出口也只会让两个人一起受伤。先给身体 30 秒降一格温。",
      stepTitle: "先做这一步",
      stepBody: "把双脚踩实地面，慢慢呼气 6 秒，等肩膀沉下来再决定要不要开口。",
      ctaLabel: "打开 3 秒急救",
      openQuick: true,
      secondaryLabel: "看对应气话换法",
      secondaryTo: `/companion/library?tab=phrases&cluster=${SCENE_PRESETS.find((s) => s.id === sceneId)?.cluster || "homework"}`,
    };
  }

  if (hasSelfBlame) {
    return {
      key: `guilt-${sceneId}-${moods.join("-")}`,
      heading: `别把这一次失控等同于“我不够好”`,
      reflection:
        "想把孩子带好是珍贵的用心，真正耗干力气的，往往是事后反复在心里审讯自己。先松开那句苛责。",
      stepTitle: "先做这一步",
      stepBody: "在「内在裁判调音台」把耳边那句责怪的声音调小两格，给今晚累了的自己留一句缓和的话。",
      ctaLabel: "去内在裁判调音台",
      ctaTo: "/companion/topic?workshop=referee",
      secondaryLabel: "做 5 秒快速分诊",
      secondaryTo: "/h5/triage",
    };
  }

  if (hasOverload) {
    return {
      key: `load-${sceneId}-${moods.join("-")}`,
      heading: `你扛了太久，现在需要留一口喘息`,
      reflection:
        `感到${moodSummary}不是你脆弱，而是生活里几乎所有重量都压在了“养育与操心”这一块上，自己几乎没有余地。`,
      stepTitle: "先做这一步",
      stepBody: "用「自我价值饼图」看看今天把多少份量押在了带娃上，试着为身体和休息腾出 10 分钟。",
      ctaLabel: "打开自我价值饼图",
      ctaTo: "/companion/topic?workshop=pie",
      secondaryLabel: "测测养育耗竭程度",
      secondaryTo: "/assessment",
    };
  }

  if (sceneId === "phone") {
    return {
      key: `phone-${moods.join("-")}`,
      heading: `守住约定需要力气，不必硬碰硬`,
      reflection:
        `眼下带着${moodSummary}去收手机，很容易演变成拉锯战。先给彼此留一个台阶，比当场争赢更有用。`,
      stepTitle: "先做这一步",
      stepBody: "把“马上交出来”换成“这局还有几分钟结束？打完这把我们一起放去客厅充电”。",
      ctaLabel: "翻看手机场景换法",
      ctaTo: "/companion/library?tab=phrases&cluster=bedtime",
      secondaryLabel: "进入松动完美工坊",
      secondaryTo: "/companion/topic",
    };
  }

  if (sceneId === "talk") {
    return {
      key: `talk-${moods.join("-")}`,
      heading: `门关上了，不代表关系断了`,
      reflection:
        `面对顶嘴和关门感到${moodSummary}非常正常。此时越堵在门口追问，孩子越只想躲进壳里。`,
      stepTitle: "先做这一步",
      stepBody: "先退后一步，说一句“我现在也有点急，晚饭后再聊”，把对话的门缝留住。",
      ctaLabel: "看青春期沟通知识卡",
      ctaTo: "/companion/library?tab=cards&cluster=talk",
      secondaryLabel: "进入今日工作台",
      secondaryTo: "/companion",
    };
  }

  return {
    key: `hw-${moods.join("-")}`,
    heading: `越催越卡时，先把大山拆成一小步`,
    reflection:
      `催作业时的${moodSummary}常常来自“怕他掉队”。当压力全堆在书桌前，孩子的大脑会先卡住而不是动笔。`,
    stepTitle: "先做这一步",
    stepBody: "把“怎么还不写”换成“先定 10 分钟，挑最顺手的一道题开个头，写完歇一口气”。",
    ctaLabel: "看作业场景说法与换法",
    ctaTo: "/companion/library?tab=phrases&cluster=homework",
    secondaryLabel: "做 5 秒快速分诊",
    secondaryTo: "/h5/triage",
  };
}

interface StoryStep {
  id: string;
  tag: string;
  title: string;
  body: string;
  image: string;
  imageAlt: string;
  caption: string;
  actionLabel: string;
  actionTo?: string;
  openQuick?: boolean;
}

const STORY_STEPS: readonly StoryStep[] = [
  {
    id: "pause",
    tag: "第一步",
    title: "情绪顶上来时，先用 3 秒停住惯性",
    body: "不必在最生气的时候逼自己讲大道理。打开 3 秒急救，顺着 60 秒呼气节拍让心率回落，把“马上要吼出口”的惯性按停。",
    image: "/media/home/step-tension.jpg",
    imageAlt: "书桌上的练习册与橡皮屑，晚间催作业的紧绷瞬间",
    caption: "当书桌前的空气开始凝固，先照顾身体，再处理事情。",
    actionLabel: "试一张 3 秒急救卡",
    openQuick: true,
  },
  {
    id: "loosen",
    tag: "第二步",
    title: "动手交互，把紧绷和自责慢慢松开",
    body: "高标准本身没错，消耗人的是把全部自我价值绑在一件没做好的小事上。在松动完美工坊里，拨动价值饼图、拧小内在裁判的音量。",
    image: "/media/home/step-pause.jpg",
    imageAlt: "清晨窗边阳光下捧着温水杯平复心情的家长",
    caption: "不必一次读完很多理论，动手拨动两分钟就能感到一点松动。",
    actionLabel: "进入松动完美工坊",
    actionTo: "/companion/topic",
  },
  {
    id: "connect",
    tag: "第三步",
    title: "换一句顺口的话，护住底线也留住温情",
    body: "冷静下来后，按眼下的真实画面翻一页水彩知识卡、挑一句不伤关系的换法，或通过分类自评看清近期消耗源头。",
    image: "/media/home/step-connect.jpg",
    imageAlt: "半掩房门外小凳上切好的橙子，安静温和的修复信号",
    caption: "一次温和的修复，比一百次完美的说教更有力量。",
    actionLabel: "翻看内容库画册",
    actionTo: "/companion/library",
  },
];

interface FeaturedPortal {
  title: string;
  kicker: string;
  desc: string;
  href: string;
  image: string;
  imageAlt: string;
  cta: string;
  tallImage?: boolean;
}

const FEATURED_PORTALS: readonly FeaturedPortal[] = [
  {
    title: "松动完美工坊",
    kicker: "核心交互体验",
    desc: "通过自我价值饼图、内在裁判调音台、微瑕实验与气话翻卡，把紧绷变成看得见的松动。",
    href: "/companion/topic",
    image: "/media/home/card-workshop.jpg",
    imageAlt: "晚间暖灯点亮的中式客厅，安静柔和的居家空间",
    cta: "进入工坊",
  },
  {
    title: "支持性测评中心",
    kicker: "33 份分类自评",
    desc: "覆盖家长育儿、成人自我照顾与学生自助，按主题分类在线填写，当场获得维度解读与推荐练习。",
    href: "/assessment",
    image: "/media/home/card-assessment.jpg",
    imageAlt: "午后暖光下的咨询室茶几与温热清茶",
    cta: "浏览全部量表",
  },
  {
    title: "内容库画册",
    kicker: "知识卡与说法速查",
    desc: "64 张水彩与青瓷双版知识卡、19 篇家庭陪伴故事与 330 条高频场景换法，免登录直接翻阅。",
    href: "/companion/library",
    image: "/media/home/card-library.jpg",
    imageAlt: "午后客厅窗边安静阅读的居家日常场景",
    cta: "翻阅内容库",
  },
];

const QUESTIONS: ReadonlyArray<readonly [string, string]> = [
  [
    "第一次打开，先点哪里最省力？",
    "如果此刻正紧绷或刚发完火，可以先在首屏右侧点选当下感受，或直接点「3 秒急救」慢下来；平静后再进入「松动完美」或翻看内容库。",
  ],
  [
    "网页端和微信小程序的数据互通吗？",
    "互通。登录同一账号后，情绪记录、练习打卡、松动完美工坊进度与 33 份支持性测评报告在网页端与小程序均可查看；网页端在大屏交互与深度阅读上更从容。",
  ],
  [
    "这里的练习和测评能用来做医学诊断吗？",
    "不能。心安处的全部练习、测评与反馈仅用于日常自我观察、情绪调节与亲子沟通参考，不替代医院精神心理科诊断、临床治疗或危机干预。",
  ],
  [
    "遇到紧急安全情况该怎么办？",
    "如遇自伤念头、家庭暴力或儿童安全风险，请停止常规练习，随时点顶栏「紧急求助」直达 12356 / 120 / 110 / 12338 官方热线或前往正规医院急诊。",
  ],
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
  const [selectedMoods, setSelectedMoods] = useState<MoodId[]>(["anxious", "guilt"]);
  const [selectedScene, setSelectedScene] = useState<SceneId>("homework");
  const [customNote, setCustomNote] = useState("");
  const [activeStep, setActiveStep] = useState(0);
  const [quickOpen, setQuickOpen] = useState(false);

  const stepRefs = useRef<Array<HTMLElement | null>>([]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (!visible) return;
        const idx = Number((visible.target as HTMLElement).dataset.stepIndex);
        if (Number.isFinite(idx)) {
          setActiveStep(idx);
        }
      },
      { rootMargin: "-22% 0px -36% 0px", threshold: [0.25, 0.55, 0.8] },
    );

    stepRefs.current.forEach((node) => {
      if (node) observer.observe(node);
    });
    return () => observer.disconnect();
  }, []);

  function toggleMood(id: MoodId) {
    setSelectedMoods((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((item) => item !== id) : prev;
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), id];
      }
      return [...prev, id];
    });
  }

  const guidance = useMemo(
    () => buildLiveGuidance(selectedMoods, selectedScene, customNote),
    [selectedMoods, selectedScene, customNote],
  );

  const currentStory = STORY_STEPS[activeStep] || STORY_STEPS[0];

  return (
    <div className="lp-page">
      <SiteHeader home staffLink={STAFF_LINK} />

      <main className="lp-container" id="main-content">
        {/* 第一屏：极简主标题 + 温茶实景意象 + 右侧「此刻状态轻交互卡」 */}
        <section className="lp-hero" id="home" aria-labelledby="lp-hero-heading">
          <div className="lp-hero-grid lp-hero-grid--editorial">
            <motion.div
              className="lp-hero-left"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="cp-kicker">家长情绪稳态与亲子陪伴</span>
              <h1 id="lp-hero-heading" className="lp-hero-title">
                保留用心，
                <br />
                也别忘了照顾自己。
              </h1>
              <p className="lp-hero-sub">情绪紧绷时，先停三秒，再找回松动。</p>

              <div className="lp-actions">
                <AppLink className="cp-btn cp-btn-primary" to="/companion/topic">
                  进入松动完美
                </AppLink>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  onClick={() => setQuickOpen(true)}
                >
                  3 秒急救
                </button>
                <AppLink className="cp-btn cp-btn-ghost" to="/companion">
                  今日工作台
                </AppLink>
              </div>

              <figure className="lp-hero-figure">
                <img
                  src="/media/home/hero-tea.jpg"
                  alt="双手轻捧一只青瓷热茶杯，柔和的居家自然光"
                  loading="eager"
                />
                <figcaption>在高频养育日常里，给自己留一杯温茶的缓冲</figcaption>
              </figure>
            </motion.div>

            <motion.section
              className="lp-checkin-card"
              aria-label="此刻状态轻交互"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="lp-checkin-head">
                <strong className="lp-preview-title">此刻状态怎么样？</strong>
                <span className="lp-checkin-hint">点 1 至 3 个接近的词</span>
              </div>

              <div className="lp-mood-grid" role="group" aria-label="选择此刻情绪感受">
                {MOOD_CHIPS.map((mood) => {
                  const active = selectedMoods.includes(mood.id);
                  return (
                    <motion.button
                      key={mood.id}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      className={`lp-mood-chip is-tone-${mood.tone}${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => toggleMood(mood.id)}
                    >
                      {mood.label}
                    </motion.button>
                  );
                })}
              </div>

              <div className="lp-scene-strip" role="group" aria-label="选择眼下场景">
                {SCENE_PRESETS.map((scene) => {
                  const active = selectedScene === scene.id;
                  return (
                    <button
                      key={scene.id}
                      type="button"
                      className={`lp-scene-chip${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setSelectedScene(scene.id)}
                    >
                      {scene.label}
                    </button>
                  );
                })}
              </div>

              <label className="lp-note-field">
                <span className="lp-note-label">补充一句眼下的小事（可选）</span>
                <input
                  type="text"
                  className="lp-note-input"
                  maxLength={80}
                  value={customNote}
                  onChange={(event) => setCustomNote(event.target.value)}
                  placeholder={
                    SCENE_PRESETS.find((s) => s.id === selectedScene)?.defaultNote ||
                    "写一句眼下的小事（可选）"
                  }
                />
              </label>

              <div className="lp-live-response" aria-live="polite">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={guidance.key}
                    className="lp-live-response-inner"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                  >
                    <p className="lp-live-heading">{guidance.heading}</p>
                    <p className="lp-preview-feedback">{guidance.reflection}</p>
                    <div className="cp-spine-note">
                      <div className="cp-spine-rail" aria-hidden="true">
                        <span className="cp-spine-joint" />
                        <span className="cp-spine-line" />
                      </div>
                      <div className="cp-spine-body">
                        <span className="cp-kicker lp-kicker-tight">{guidance.stepTitle}</span>
                        <span className="lp-preview-step">{guidance.stepBody}</span>
                      </div>
                    </div>

                    <div className="lp-live-actions">
                      {guidance.openQuick ? (
                        <button
                          type="button"
                          className="cp-btn cp-btn-primary cp-btn-sm"
                          onClick={() => setQuickOpen(true)}
                        >
                          {guidance.ctaLabel}
                        </button>
                      ) : (
                        <AppLink
                          className="cp-btn cp-btn-primary cp-btn-sm"
                          to={guidance.ctaTo || "/companion/topic"}
                        >
                          {guidance.ctaLabel}
                        </AppLink>
                      )}
                      <AppLink className="cp-text-link" to={guidance.secondaryTo}>
                        {guidance.secondaryLabel}
                      </AppLink>
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.section>
          </div>
        </section>

        {/* 第二屏：克制的苹果式 Sticky 3 步滚动叙事带 */}
        <section className="lp-section lp-story-section" id="rhythm" aria-labelledby="lp-story-heading">
          <div className="lp-section-intro">
            <h2 id="lp-story-heading" className="lp-section-title">
              一次紧绷，如何慢慢松开
            </h2>
            <p className="cp-help lp-section-lead">
              顺着节奏走完三步，不必一口气记住所有方法。
            </p>
          </div>

          <div className="lp-story-grid">
            <div className="lp-story-stage" aria-live="polite">
              <div className="lp-story-frame">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentStory.id}
                    className="lp-story-media"
                    initial={{ opacity: 0, scale: 1.03 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.99 }}
                    transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <img src={currentStory.image} alt={currentStory.imageAlt} />
                  </motion.div>
                </AnimatePresence>

                <div className="lp-story-stage-meta">
                  <div className="lp-story-dots" role="tablist" aria-label="切换三步体验画面">
                    {STORY_STEPS.map((step, index) => {
                      const active = activeStep === index;
                      return (
                        <button
                          key={step.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={`lp-story-tab${active ? " is-active" : ""}`}
                          onClick={() => setActiveStep(index)}
                        >
                          {active ? (
                            <motion.span
                              layoutId="lp-story-pill"
                              className="lp-story-tab-bg"
                              transition={{ type: "spring", stiffness: 320, damping: 30 }}
                            />
                          ) : null}
                          <span className="lp-story-tab-label">{step.tag}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="lp-story-caption">{currentStory.caption}</p>
                </div>
              </div>
            </div>

            <div className="lp-story-chapters">
              {STORY_STEPS.map((step, index) => {
                const active = activeStep === index;
                return (
                  <article
                    key={step.id}
                    ref={(node) => {
                      stepRefs.current[index] = node;
                    }}
                    data-step-index={index}
                    className={`lp-story-chapter lp-scroll-reveal${active ? " is-active" : ""}`}
                    onMouseEnter={() => setActiveStep(index)}
                    onClick={() => setActiveStep(index)}
                  >
                    <div className="lp-story-mobile-media">
                      <img src={step.image} alt={step.imageAlt} />
                    </div>
                    <span className="lp-story-tag">{step.tag}</span>
                    <h3 className="lp-story-chapter-title">{step.title}</h3>
                    <p className="lp-story-chapter-body">{step.body}</p>
                    <div className="lp-story-chapter-action">
                      {step.openQuick ? (
                        <button
                          type="button"
                          className="cp-btn cp-btn-secondary cp-btn-sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            setQuickOpen(true);
                          }}
                        >
                          {step.actionLabel}
                        </button>
                      ) : (
                        <AppLink
                          className="cp-btn cp-btn-secondary cp-btn-sm"
                          to={step.actionTo || "/companion/topic"}
                        >
                          {step.actionLabel}
                        </AppLink>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* 第三屏：精选专题与测评（3 张真实图文大卡 + 轻量直达条，替代原 8 条目录） */}
        <section className="lp-section" id="portals" aria-labelledby="lp-portals-heading">
          <div className="cp-row-between">
            <div>
              <h2 id="lp-portals-heading" className="lp-section-title">
                从最顺手的入口开始
              </h2>
            </div>
            <AppLink className="cp-btn cp-btn-outline cp-btn-sm" to="/companion">
              进入今日工作台
            </AppLink>
          </div>

          <div className="lp-portal-grid">
            {FEATURED_PORTALS.map((portal) => (
              <div key={portal.href} className="lp-scroll-reveal">
                <AppLink to={portal.href} className="lp-portal-card">
                  <div className={`lp-portal-cover${portal.tallImage ? " is-poster" : ""}`}>
                    <img src={portal.image} alt={portal.imageAlt} />
                  </div>
                  <div className="lp-portal-body">
                    <span className="lp-portal-kicker">{portal.kicker}</span>
                    <h3 className="lp-portal-title">{portal.title}</h3>
                    <p className="lp-portal-desc">{portal.desc}</p>
                    <span className="lp-portal-cta">{portal.cta}</span>
                  </div>
                </AppLink>
              </div>
            ))}
          </div>

          <nav className="lp-quiet-strip" aria-label="其他常用入口">
            <AppLink className="lp-quiet-link" to="/companion/training">
              84 张练习卡与 5 门主题短课
            </AppLink>
            <AppLink className="lp-quiet-link" to="/h5/triage">
              5 秒快速分诊
            </AppLink>
            <AppLink className="lp-quiet-link" to="/h5/checkout">
              养育压力模式图谱样张
            </AppLink>
            <AppLink className="lp-quiet-link is-risk" to="/emergency">
              紧急求助热线（12356 / 120 / 110 / 12338）
            </AppLink>
          </nav>
        </section>

        {/* 第四屏：简洁常见问题 */}
        <section className="lp-section lp-section--last" id="faq" aria-labelledby="lp-faq-heading">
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
