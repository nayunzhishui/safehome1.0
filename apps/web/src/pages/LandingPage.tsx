// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 心安处首页（Stage 13 · W13-01）：宣纸微观肌理 + 昼夜自适应 WebGL2 晨光水墨光影与粒子 +
// 桌面端克制水彩水痕光标拖尾 + 宣纸渗墨显影转场 + 弹簧数字翻牌与柔和模糊轮播提示 +
// 温润光学 Spotlight 轻交互卡（对接后端统一风控与脱敏同行共鸣）+ Sticky 3 步纸页叙事 +
// 光学悬浮专题画册（同步 Stage 11 9 门音视频短课与 24 支科普动画）+ 平滑物理手风琴 FAQ。
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { AnimatePresence, motion, useScroll, useTransform } from "motion/react";
import {
  AmbientCeladonCanvas,
  resolveCircadianLight,
  type AmbientMoodTone,
} from "../components/AmbientCeladonCanvas";
import { QuickCardModal } from "../components/QuickCardModal";
import { SpringNumberTicker } from "../components/SpringNumberTicker";
import { StoryStageCanvas } from "../components/StoryStageCanvas";
import { WatercolorCursorTrail } from "../components/WatercolorCursorTrail";
import { SiteFooter, SiteHeader, type SiteStaffLink } from "../components/WebUi";
import { AppLink } from "../router";
import { requestWritingFeedback } from "../services/domains/contentLibraryApi";
import { fetchHomePeerCounts, type HomePeerClusterCount } from "../services/domains/h5FlowApi";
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
  clusterId: string;
  backendScene: string;
  defaultNote: string;
  placeholderHints: readonly string[];
}

const SCENE_PRESETS: readonly ScenePreset[] = [
  {
    id: "homework",
    label: "催作业",
    cluster: "homework",
    clusterId: "CL-01",
    backendScene: "作业拖延",
    defaultNote: "作业拖到很晚还没动笔，越催越僵。",
    placeholderHints: [
      "比如：催了三遍写作业，他还在橡皮上抠洞…",
      "比如：错了一道简单题，一下子就忍不住拔高音量…",
      "比如：已经十点了还剩半张卷子，越催越僵…",
    ],
  },
  {
    id: "phone",
    label: "手机拉扯",
    cluster: "bedtime",
    clusterId: "CL-03",
    backendScene: "手机使用",
    defaultNote: "约好的时间到了还不肯放下手机。",
    placeholderHints: [
      "比如：约好玩二十分钟，叫了三次还不肯放下手机…",
      "比如：一收平板就拉长脸摔东西，我气得手抖…",
      "比如：怕他熬夜伤眼睛，又不想每晚都像打仗…",
    ],
  },
  {
    id: "guilt",
    label: "吼完自责",
    cluster: "guilt",
    clusterId: "CL-07",
    backendScene: "养育完美主义",
    defaultNote: "刚才没忍住拔高了嗓门，现在心里发堵。",
    placeholderHints: [
      "比如：刚才没忍住吼了出来，看他眼圈红了心里好堵…",
      "比如：总觉得自己情绪稳不住，不是称职的家长…",
      "比如：明知道讲道理没用，可当时就是停不下来…",
    ],
  },
  {
    id: "talk",
    label: "顶嘴关门",
    cluster: "talk",
    clusterId: "CL-04",
    backendScene: "亲子沟通",
    defaultNote: "一开口就顶嘴或直接回房关上门。",
    placeholderHints: [
      "比如：只是关心一句今天怎么样，他回屋就把门反锁了…",
      "比如：刚说两句他就顶嘴，觉得我什么都不懂…",
      "比如：想好好聊聊，话一出口又变成了指责…",
    ],
  },
  {
    id: "load",
    label: "两头操心",
    cluster: "load",
    clusterId: "CL-06",
    backendScene: "家务分工",
    defaultNote: "工作家务和带娃全压在身上，快撑不住了。",
    placeholderHints: [
      "比如：上班连轴转回来还要盯作业，感觉快撑不住了…",
      "比如：家里大小事全压在我身上，连喘口气都觉得奢侈…",
      "比如：既怕工作出错又怕带不好娃，两头都在自责…",
    ],
  },
];

// 本地高危瞬时兜底词根（与后端 unified_risk_triage.json 高危核心一致，断网也能 0ms 保护）
const INSTANT_HIGH_RISK_RE =
  /(不想活|活不下去|自杀|轻生|结束生命|跳楼|割腕|伤害自己|掐死|打死孩子|失控想打|家暴|被打伤|孩子自伤|孩子不想活)/;

interface HotlineDisplay {
  number: string;
  label: string;
}

const DEFAULT_DK09_HOTLINES: readonly HotlineDisplay[] = [
  { number: "12356", label: "全国统一心理援助热线" },
  { number: "120", label: "医疗急救" },
  { number: "110", label: "紧急报警" },
  { number: "12338", label: "全国妇联妇女维权公益服务热线" },
];

interface LiveRiskState {
  tier: "low" | "medium" | "high";
  needsConfirmation?: boolean;
  message: string;
  hotlines: HotlineDisplay[];
}

interface LiveGuidance {
  key: string;
  heading: string;
  reflection: string;
  stepBody: string;
  ctaLabel: string;
  ctaTo?: string;
  openQuick?: boolean;
  secondaryLabel: string;
  secondaryTo: string;
}

function resolveDominantTone(moods: readonly MoodId[], sceneId: SceneId): AmbientMoodTone {
  let warm = 0;
  let cool = 0;
  let deep = 0;
  for (const id of moods) {
    const found = MOOD_CHIPS.find((item) => item.id === id);
    if (!found) continue;
    if (found.tone === "warm") warm += 1;
    else if (found.tone === "cool") cool += 1;
    else deep += 1;
  }
  if (moods.includes("angry") || moods.includes("tight")) return "warm";
  if (warm > cool && warm > deep) return "warm";
  if (deep > warm && deep > cool) return "deep";
  if (cool > warm && cool >= deep) return "cool";
  return "calm";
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
    /气死|炸|崩溃|发抖|控制不住|掀桌/.test(cleanNote);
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
      reflection: `感到${moodSummary}不是你脆弱，而是生活里几乎所有重量都压在了“养育与操心”这一块上，自己几乎没有余地。`,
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
      reflection: `眼下带着${moodSummary}去收手机，很容易演变成拉锯战。先给彼此留一个台阶，比当场争赢更有用。`,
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
      reflection: `面对顶嘴和关门感到${moodSummary}非常正常。此时越堵在门口追问，孩子越只想躲进壳里。`,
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
    reflection: `催作业时的${moodSummary}常常来自“怕孩子掉队”。当压力全堆在书桌前，孩子的大脑会先卡住而不是动笔。`,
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
    imageAlt: "原木沙漏、泛起微澜的青瓷水碗与静放的绿叶水彩手账插画",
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
    imageAlt: "五色手绘水彩陶盘、原木音量旋钮与橄榄枝博物手账插画",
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
    imageAlt: "半掩木门透出暖光，门口小凳上青瓷小碟盛着剥好的橘子与素白便签水彩插画",
    caption: "一次温和的修复，比一百次完美的说教更有力量。",
    actionLabel: "翻看内容库画册",
    actionTo: "/companion/library",
  },
];

interface FeaturedPortal {
  title: string;
  desc: string;
  href: string;
  image: string;
  imageAlt: string;
  cta: string;
  badgeParts: ReadonlyArray<{ type: "num"; value: number } | { type: "text"; value: string }>;
}

const FEATURED_PORTALS: readonly FeaturedPortal[] = [
  {
    title: "松动完美工坊",
    badgeParts: [
      { type: "num", value: 5 },
      { type: "text", value: " 套互动工具" },
    ],
    desc: "拨动自我价值饼图、拧小内在裁判音量、做一件微瑕小实验，把紧绷变成看得见的松动。",
    href: "/companion/topic",
    image: "/media/home/card-workshop.jpg",
    imageAlt: "黄铜原木小天平、金缮白瓷茶杯与青瓷暖赭水彩手稿插画",
    cta: "进入工坊",
  },
  {
    title: "支持性测评中心",
    badgeParts: [
      { type: "num", value: 33 },
      { type: "text", value: " 份分类量表" },
    ],
    desc: "覆盖家长育儿、成人自我照顾与学生自助，在线填写即得维度解读、历次对比与练习建议。",
    href: "/assessment",
    image: "/media/home/card-assessment.jpg",
    imageAlt: "线装手账本、黄铜指南针、原木尺与绿叶玻璃瓶博物手账水彩插画",
    cta: "浏览全部量表",
  },
  {
    title: "内容库画册",
    badgeParts: [
      { type: "num", value: 64 },
      { type: "text", value: " 卡与 " },
      { type: "num", value: 330 },
      { type: "text", value: " 换法" },
    ],
    desc: "水彩与青瓷双版知识卡、19 篇家庭陪伴故事与场景气话换法，免登录随手翻阅收藏。",
    href: "/companion/library",
    image: "/media/home/card-library.jpg",
    imageAlt: "麻绳轻系的四张手绘水彩口袋卡片与画笔笔搁博物手账插画",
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

function FaqChevron({ open }: { open: boolean }) {
  return (
    <motion.span
      className="lp-faq-chevron"
      aria-hidden="true"
      animate={{ rotate: open ? 180 : 0 }}
      transition={{ type: "spring", stiffness: 320, damping: 26 }}
    >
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
    </motion.span>
  );
}

function PortalArrow() {
  return (
    <svg
      className="lp-portal-cta-arrow"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 12h14m-5-5 5 5-5 5" />
    </svg>
  );
}

function updateOpticalCard(
  event: ReactPointerEvent<HTMLElement>,
  maxTiltDeg: number,
  skipTilt = false,
) {
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const nx = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1)));
  const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1)));
  el.style.setProperty("--spot-x", `${(nx * 100).toFixed(1)}%`);
  el.style.setProperty("--spot-y", `${(ny * 100).toFixed(1)}%`);
  el.style.setProperty("--parallax-x", `${((0.5 - nx) * 14).toFixed(1)}px`);
  el.style.setProperty("--parallax-y", `${((0.5 - ny) * 10).toFixed(1)}px`);
  if (skipTilt) {
    el.style.setProperty("--tilt-x", "0deg");
    el.style.setProperty("--tilt-y", "0deg");
    return;
  }
  const tiltY = (nx - 0.5) * 2 * maxTiltDeg;
  const tiltX = (0.5 - ny) * 2 * maxTiltDeg;
  el.style.setProperty("--tilt-x", `${tiltX.toFixed(2)}deg`);
  el.style.setProperty("--tilt-y", `${tiltY.toFixed(2)}deg`);
}

function resetOpticalCard(event: ReactPointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  el.style.setProperty("--tilt-x", "0deg");
  el.style.setProperty("--tilt-y", "0deg");
  el.style.setProperty("--parallax-x", "0px");
  el.style.setProperty("--parallax-y", "0px");
}

function updateMagneticPill(event: ReactPointerEvent<HTMLElement>) {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const nx = (event.clientX - rect.left) / Math.max(rect.width, 1) - 0.5;
  const ny = (event.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
  el.style.setProperty("--mag-x", `${(nx * 10).toFixed(1)}px`);
  el.style.setProperty("--mag-y", `${(ny * 6).toFixed(1)}px`);
}

function resetMagneticPill(event: ReactPointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  el.style.setProperty("--mag-x", "0px");
  el.style.setProperty("--mag-y", "0px");
}

function spawnInkRipple(
  event: ReactMouseEvent<HTMLElement>,
  tone: "celadon" | "warm" = "celadon",
) {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 1.15;
  const hasCoords = event.clientX !== 0 || event.clientY !== 0;
  const x = hasCoords ? event.clientX - rect.left - size / 2 : rect.width / 2 - size / 2;
  const y = hasCoords ? event.clientY - rect.top - size / 2 : rect.height / 2 - size / 2;
  const ripple = document.createElement("span");
  ripple.className = `lp-ink-ripple is-${tone}`;
  ripple.style.width = `${size.toFixed(1)}px`;
  ripple.style.height = `${size.toFixed(1)}px`;
  ripple.style.left = `${x.toFixed(1)}px`;
  ripple.style.top = `${y.toFixed(1)}px`;
  ripple.setAttribute("aria-hidden", "true");
  el.appendChild(ripple);
  window.setTimeout(() => {
    ripple.remove();
  }, 620);
}

function TeaSteamWisps() {
  return (
    <svg
      className="lp-tea-steam"
      viewBox="0 0 120 110"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="lp-steam-strand lp-steam-strand--a"
        d="M44 102 C36 80, 56 66, 46 44 C38 26, 52 16, 48 4"
        stroke="currentColor"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <path
        className="lp-steam-strand lp-steam-strand--b"
        d="M64 106 C74 82, 54 64, 66 42 C74 26, 62 14, 68 2"
        stroke="currentColor"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <path
        className="lp-steam-strand lp-steam-strand--c"
        d="M80 100 C74 82, 86 68, 78 48 C72 34, 82 22, 78 10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LandingPage() {
  const [selectedMoods, setSelectedMoods] = useState<MoodId[]>(["anxious", "guilt"]);
  const [selectedScene, setSelectedScene] = useState<SceneId>("homework");
  const [customNote, setCustomNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [quickOpen, setQuickOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [peerCounts, setPeerCounts] = useState<Record<string, HomePeerClusterCount>>({});
  const [liveRisk, setLiveRisk] = useState<LiveRiskState | null>(null);
  const [noteFocused, setNoteFocused] = useState(false);
  const [stagePointer, setStagePointer] = useState({ x: 0.5, y: 0.5, active: false });
  const [stageRipple, setStageRipple] = useState({ x: 0.5, y: 0.5, seq: 0 });
  const [circadian, setCircadian] = useState(() => resolveCircadianLight());
  const [hintIndex, setHintIndex] = useState(0);
  const [storyBleedActive, setStoryBleedActive] = useState(false);

  const heroSectionRef = useRef<HTMLElement | null>(null);
  const stepRefs = useRef<Array<HTMLElement | null>>([]);
  const riskReqSeqRef = useRef(0);
  const prevStepRef = useRef(0);
  const storyTurbRef = useRef<SVGFETurbulenceElement | null>(null);
  const storyDispRef = useRef<SVGFEDisplacementMapElement | null>(null);

  // Subtle GPU-only scroll micro-parallax on Hero tea illustration
  const { scrollYProgress: heroScrollProgress } = useScroll({
    target: heroSectionRef,
    offset: ["start start", "end start"],
  });
  const teaParallaxY = useTransform(heroScrollProgress, [0, 1], [0, -20]);

  // Circadian natural lighting refresh every 10 minutes
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCircadian(resolveCircadianLight());
    }, 600_000);
    return () => window.clearInterval(timer);
  }, []);

  // Morphing placeholder soft cycling per selected scene (paused while user has typed)
  useEffect(() => {
    setHintIndex(0);
  }, [selectedScene]);

  useEffect(() => {
    if (customNote.trim().length > 0) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setHintIndex((prev) => (prev + 1) % 3);
    }, 4200);
    return () => window.clearInterval(timer);
  }, [customNote, selectedScene]);

  // Ink-Bleed Reveal SVG displacement tween when Screen 2 switches illustration steps
  useEffect(() => {
    if (activeStep === prevStepRef.current) return;
    prevStepRef.current = activeStep;

    if (
      typeof window === "undefined" ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      return;
    }

    const dispNode = storyDispRef.current;
    const turbNode = storyTurbRef.current;
    if (!dispNode) return;

    turbNode?.setAttribute("seed", String(9 + activeStep * 7));
    dispNode.setAttribute("scale", "34");
    setStoryBleedActive(true);

    const start = performance.now();
    const duration = 680;
    let rafId = 0;

    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const easeOut = 1 - Math.pow(1 - p, 3);
      const currentScale = Math.max(0, (1 - easeOut) * 34);
      dispNode.setAttribute("scale", currentScale.toFixed(2));
      if (p < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        dispNode.setAttribute("scale", "0");
        setStoryBleedActive(false);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      dispNode.setAttribute("scale", "0");
      setStoryBleedActive(false);
    };
  }, [activeStep]);

  // H7: Quietly fetch anonymized 30-day peer resonance counts on mount (zero error noise if offline)
  useEffect(() => {
    let alive = true;
    void fetchHomePeerCounts().then((counts) => {
      if (alive) setPeerCounts(counts);
    });
    return () => {
      alive = false;
    };
  }, []);

  // H7: Instant local + debounced backend unified risk screening when user types a note
  useEffect(() => {
    const trimmed = customNote.trim();
    const seq = ++riskReqSeqRef.current;

    if (trimmed.length < 2) {
      setLiveRisk(null);
      return;
    }

    if (INSTANT_HIGH_RISK_RE.test(trimmed)) {
      setLiveRisk({
        tier: "high",
        message: "感受到此刻的压力已经非常沉重。现在先停下常规练习，优先护住你和孩子的安全，随时可以直接拨打下方官方热线。",
        hotlines: [...DEFAULT_DK09_HOTLINES],
      });
    }

    const activeSceneObj = SCENE_PRESETS.find((item) => item.id === selectedScene) || SCENE_PRESETS[0];
    const timer = window.setTimeout(() => {
      void requestWritingFeedback({
        text: trimmed,
        scene: activeSceneObj.backendScene,
        scene_cluster: activeSceneObj.clusterId,
      })
        .then((res) => {
          if (seq !== riskReqSeqRef.current) return;
          const assessment = res.risk_assessment;
          const tier = (assessment?.risk_tier || res.risk_level || "low").toLowerCase();

          if (res.crisis_intercept || tier === "high") {
            const ordered = assessment?.hotlines_ordered?.length
              ? assessment.hotlines_ordered.map((item) => ({
                  number: item.number,
                  label: item.official_name || item.name || "官方热线",
                }))
              : [...DEFAULT_DK09_HOTLINES];
            setLiveRisk({
              tier: "high",
              message:
                assessment?.safe_response ||
                res.safety_guidance?.message ||
                "此刻先暂停常规练习，优先护住你和孩子的安全，请联系身边可信亲友或直接拨打官方援助热线。",
              hotlines: ordered,
            });
            return;
          }

          if (assessment?.needs_confirmation || tier === "medium") {
            setLiveRisk({
              tier: "medium",
              needsConfirmation: Boolean(assessment?.needs_confirmation),
              message:
                assessment?.safe_response ||
                "听得出这会儿你已经很吃力了。如果此刻感到快撑不住或有安全顾虑，随时可以直接打开紧急求助。",
              hotlines: [...DEFAULT_DK09_HOTLINES],
            });
            return;
          }

          setLiveRisk(null);
        })
        .catch(() => {
          // Offline fallback already handled synchronously above
        });
    }, 520);

    return () => window.clearTimeout(timer);
  }, [customNote, selectedScene]);

  // Sticky 3-step scroll observer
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

  const dominantTone = useMemo(
    () => resolveDominantTone(selectedMoods, selectedScene),
    [selectedMoods, selectedScene],
  );

  const guidance = useMemo(
    () => buildLiveGuidance(selectedMoods, selectedScene, customNote),
    [selectedMoods, selectedScene, customNote],
  );

  const activeScenePreset = useMemo(
    () => SCENE_PRESETS.find((s) => s.id === selectedScene) || SCENE_PRESETS[0],
    [selectedScene],
  );

  const activePeerInfo = peerCounts[activeScenePreset.clusterId];
  const visiblePeerCount =
    activePeerInfo && typeof activePeerInfo.n === "number" && activePeerInfo.n >= 10
      ? activePeerInfo.n
      : null;

  const currentStory = STORY_STEPS[activeStep] || STORY_STEPS[0];
  const currentPlaceholderHint =
    activeScenePreset.placeholderHints[hintIndex % activeScenePreset.placeholderHints.length] ||
    activeScenePreset.defaultNote;

  return (
    <div className={`lp-page is-circadian-${circadian.phase}`}>
      <svg
        className="lp-svg-defs"
        width="0"
        height="0"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <filter id="lp-ink-bleed-story" x="-12%" y="-12%" width="124%" height="124%">
            <feTurbulence
              ref={storyTurbRef}
              type="fractalNoise"
              baseFrequency="0.024"
              numOctaves="3"
              seed="9"
              result="inkNoise"
            />
            <feDisplacementMap
              ref={storyDispRef}
              in="SourceGraphic"
              in2="inkNoise"
              scale="0"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
      <div className="lp-paper-grain" aria-hidden="true" />
      <WatercolorCursorTrail
        tone={dominantTone}
        circadianPhase={circadian.phase}
        disabled={quickOpen || liveRisk?.tier === "high"}
      />
      <SiteHeader home staffLink={STAFF_LINK} />

      <main className="lp-main" id="main-content">
        {/* 第一屏：宣纸昼夜自适应水墨 Shader + 微粒氛围 + 左排印与温茶水彩 + 右温润光学轻交互卡 */}
        <section
          ref={heroSectionRef}
          className="lp-hero-band"
          id="home"
          aria-labelledby="lp-hero-heading"
        >
          <AmbientCeladonCanvas moodTone={dominantTone} circadian={circadian} />

          <div className="lp-container lp-hero">
            <div className="lp-hero-grid lp-hero-grid--editorial">
              <motion.div
                className="lp-hero-left"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.46, ease: [0.22, 1, 0.36, 1] }}
              >
                <h1 id="lp-hero-heading" className="lp-hero-title">
                  <motion.span
                    className="lp-hero-title-line"
                    initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{ duration: 0.56, ease: [0.22, 1, 0.36, 1] }}
                  >
                    保留用心，
                  </motion.span>
                  <motion.span
                    className="lp-hero-title-line"
                    initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{ duration: 0.62, delay: 0.11, ease: [0.22, 1, 0.36, 1] }}
                  >
                    也别忘了照顾自己。
                  </motion.span>
                </h1>
                <motion.p
                  className="lp-hero-sub"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  情绪紧绷时，先停三秒，再找回松动。
                </motion.p>

                <div className="lp-actions">
                  <AppLink
                    className="cp-btn cp-btn-primary lp-cta-primary lp-ripple-host"
                    to="/companion/topic"
                    onClick={(event) => spawnInkRipple(event, "warm")}
                  >
                    进入松动完美
                  </AppLink>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary lp-cta-secondary lp-ripple-host"
                    onClick={(event) => {
                      spawnInkRipple(event, "celadon");
                      setQuickOpen(true);
                    }}
                  >
                    3 秒急救
                  </button>
                </div>

                <motion.figure
                  className="lp-hero-figure lp-hero-figure--watercolor"
                  style={{ y: teaParallaxY }}
                >
                  <span className="lp-hero-tea-aura" aria-hidden="true" />
                  <TeaSteamWisps />
                  <img
                    src="/media/home/hero-tea.jpg"
                    alt="青瓷热茶杯、一枝青竹叶与翻开的空白手账本博物学水彩插画"
                    loading="eager"
                  />
                </motion.figure>
              </motion.div>

              <motion.section
                className={`lp-checkin-card lp-spotlight-card lp-tilt-card lp-border-beam is-tone-${dominantTone}`}
                aria-label="此刻状态轻交互"
                initial={{ opacity: 0, y: 16, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.52, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                onPointerMove={(event) => updateOpticalCard(event, 1.5, noteFocused)}
                onPointerLeave={resetOpticalCard}
              >
                <span className="lp-border-beam-ring" aria-hidden="true" />
                <div className="lp-checkin-head">
                  <div className="lp-checkin-title-wrap">
                    <span className={`lp-tone-dot is-tone-${dominantTone}`} aria-hidden="true" />
                    <strong className="lp-preview-title">此刻状态怎么样？</strong>
                  </div>
                  <span className="lp-checkin-hint">
                    已选 <SpringNumberTicker value={selectedMoods.length} className="lp-checkin-hint-num" /> / 3 个感受
                  </span>
                </div>

                <div className="lp-mood-grid" role="group" aria-label="选择此刻情绪感受">
                  {MOOD_CHIPS.map((mood) => {
                    const active = selectedMoods.includes(mood.id);
                    return (
                      <motion.button
                        key={mood.id}
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        transition={{ type: "spring", stiffness: 420, damping: 28 }}
                        className={`lp-mood-chip lp-ripple-host is-tone-${mood.tone}${active ? " is-active" : ""}`}
                        aria-pressed={active}
                        onClick={(event) => {
                          spawnInkRipple(event, mood.tone === "warm" ? "warm" : "celadon");
                          toggleMood(mood.id);
                        }}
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
                        className={`lp-scene-chip lp-ripple-host${active ? " is-active" : ""}`}
                        aria-pressed={active}
                        onClick={(event) => {
                          spawnInkRipple(event, "celadon");
                          setSelectedScene(scene.id);
                        }}
                      >
                        {active ? (
                          <motion.span
                            layoutId="lp-scene-pill"
                            className="lp-scene-chip-bg"
                            transition={{ type: "spring", stiffness: 380, damping: 32 }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="lp-scene-chip-label">{scene.label}</span>
                      </button>
                    );
                  })}
                </div>

                {visiblePeerCount !== null ? (
                  <p className="lp-peer-resonance" aria-live="polite">
                    近 30 天有 <SpringNumberTicker value={visiblePeerCount} suffix="+" className="lp-peer-num" /> 位家长也经历过类似画面，你不是一个人。
                  </p>
                ) : null}

                <div className="lp-note-disclosure">
                  <div className="lp-note-toggle-row">
                    <button
                      type="button"
                      className="lp-note-toggle"
                      aria-expanded={noteOpen}
                      aria-controls="lp-hero-note-field"
                      onClick={() => setNoteOpen((prev) => !prev)}
                    >
                      <span>{noteOpen ? "收起补充说明" : "＋ 补充一句眼下的小事"}</span>
                      {!noteOpen && customNote.trim() ? (
                        <span className="lp-note-toggle-filled">已填写</span>
                      ) : null}
                    </button>
                    {!noteOpen && !customNote.trim() ? (
                      <div className="lp-note-whisper" aria-hidden="true">
                        <AnimatePresence mode="wait">
                          <motion.span
                            key={`${selectedScene}-whisper-${hintIndex}`}
                            className="lp-note-whisper-text"
                            initial={{ opacity: 0, y: 5, filter: "blur(4px)" }}
                            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                            exit={{ opacity: 0, y: -5, filter: "blur(4px)" }}
                            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                          >
                            {currentPlaceholderHint}
                          </motion.span>
                        </AnimatePresence>
                      </div>
                    ) : null}
                  </div>
                  <div
                    id="lp-hero-note-field"
                    className={`lp-note-collapse${noteOpen ? " is-open" : ""}`}
                    aria-hidden={!noteOpen}
                  >
                    <div className="lp-note-field">
                      <label className="lp-note-label" htmlFor="lp-hero-note-input">
                        补充一句眼下的小事（可选）
                      </label>
                      <div className="lp-note-input-wrap">
                        <input
                          id="lp-hero-note-input"
                          type="text"
                          className="lp-note-input"
                          maxLength={80}
                          tabIndex={noteOpen ? 0 : -1}
                          value={customNote}
                          onFocus={() => setNoteFocused(true)}
                          onBlur={() => setNoteFocused(false)}
                          onChange={(event) => setCustomNote(event.target.value)}
                          aria-label="补充一句眼下的小事"
                          placeholder=""
                        />
                        {!customNote ? (
                          <div className="lp-note-morph-placeholder" aria-hidden="true">
                            <AnimatePresence mode="wait">
                              <motion.span
                                key={`${selectedScene}-ph-${hintIndex}`}
                                className="lp-note-morph-placeholder-text"
                                initial={{ opacity: 0, y: 5, filter: "blur(4px)" }}
                                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                                exit={{ opacity: 0, y: -5, filter: "blur(4px)" }}
                                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                              >
                                {currentPlaceholderHint}
                              </motion.span>
                            </AnimatePresence>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="lp-live-response" aria-live="polite">
                  <AnimatePresence mode="wait">
                    {liveRisk?.tier === "high" ? (
                      <motion.div
                        key="risk-high"
                        className="lp-live-response-inner lp-live-response--crisis"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.22, ease: "easeOut" }}
                      >
                        <p className="lp-live-heading lp-live-heading--crisis">
                          此刻先把安全放在第一位
                        </p>
                        <p className="lp-preview-feedback">{liveRisk.message}</p>
                        <div className="lp-crisis-hotlines">
                          {liveRisk.hotlines.map((line) => (
                            <a
                              key={line.number}
                              href={`tel:${line.number}`}
                              className="lp-crisis-hotline-pill"
                            >
                              <span className="lp-crisis-hotline-num">{line.number}</span>
                              <span>{line.label}</span>
                            </a>
                          ))}
                        </div>
                        <div className="lp-live-actions">
                          <AppLink className="cp-btn cp-btn-danger cp-btn-sm" to="/emergency">
                            立即打开紧急求助
                          </AppLink>
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        key={guidance.key}
                        className={`lp-live-response-inner lp-live-response--ink is-tone-${dominantTone}`}
                        initial={{
                          opacity: 0,
                          y: 6,
                          filter: "blur(4px)",
                          clipPath: "inset(0 0 12% 0 round 12px)",
                        }}
                        animate={{
                          opacity: 1,
                          y: 0,
                          filter: "blur(0px)",
                          clipPath: "inset(0 0 0% 0 round 12px)",
                        }}
                        exit={{ opacity: 0, y: -4, filter: "blur(2px)" }}
                        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <span className="lp-ink-bloom-veil" aria-hidden="true" />
                        <p className="lp-live-heading">{guidance.heading}</p>
                        <p className="lp-preview-feedback">{guidance.reflection}</p>
                        <p className={`lp-live-step is-tone-${dominantTone}`}>{guidance.stepBody}</p>

                        {liveRisk?.tier === "medium" ? (
                          <div className="lp-live-safety-note" role="status">
                            <span>{liveRisk.message}</span>
                            <AppLink className="lp-live-safety-link" to="/emergency">
                              紧急求助（12356 / 120 / 110 / 12338）
                            </AppLink>
                          </div>
                        ) : null}

                        <div className="lp-live-actions">
                          {guidance.openQuick ? (
                            <button
                              type="button"
                              className="cp-btn cp-btn-tonal cp-btn-sm"
                              onClick={() => setQuickOpen(true)}
                            >
                              {guidance.ctaLabel}
                            </button>
                          ) : (
                            <AppLink
                              className="cp-btn cp-btn-tonal cp-btn-sm"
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
                    )}
                  </AnimatePresence>
                </div>
              </motion.section>
            </div>
          </div>
        </section>

        <div className="lp-container">
          {/* 第二屏：克制的苹果式 Sticky 3 步纸页滚动叙事（随步骤联动水墨色温光晕与水波） */}
          <section
            className={`lp-section lp-story-section is-step-${activeStep}`}
            id="rhythm"
            aria-labelledby="lp-story-heading"
          >
            <span className="lp-story-ambient-wash" aria-hidden="true" />
            <div className="lp-section-intro">
              <h2 id="lp-story-heading" className="lp-section-title">
                一次紧绷，如何慢慢松开
              </h2>
            </div>

            <div className="lp-story-grid">
              <div className="lp-story-stage lp-tilt-perspective" aria-live="polite">
                <div
                  className={`lp-story-frame lp-story-frame--elevated lp-spotlight-card lp-tilt-card lp-border-beam is-step-${activeStep}`}
                  onPointerMove={(event) => {
                    updateOpticalCard(event, 3.6);
                    const rect = event.currentTarget.getBoundingClientRect();
                    setStagePointer({
                      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1))),
                      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1))),
                      active: true,
                    });
                  }}
                  onPointerLeave={(event) => {
                    resetOpticalCard(event);
                    setStagePointer((prev) => ({ ...prev, active: false }));
                  }}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setStageRipple((prev) => ({
                      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1))),
                      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1))),
                      seq: prev.seq + 1,
                    }));
                  }}
                >
                  <span className="lp-border-beam-ring" aria-hidden="true" />
                  <div className="lp-story-media lp-story-media--watercolor">
                    <span className={`lp-story-stage-glow is-step-${activeStep}`} aria-hidden="true" />
                    <span
                      key={`story-bleed-${activeStep}`}
                      className={`lp-story-ink-wash is-step-${activeStep}`}
                      aria-hidden="true"
                    />
                    <StoryStageCanvas
                      activeStep={activeStep}
                      pointerNorm={stagePointer}
                      rippleSignal={stageRipple}
                    />
                    <div
                      className={`lp-story-media-parallax${storyBleedActive ? " is-ink-bleeding" : ""}`}
                    >
                      {STORY_STEPS.map((step, index) => {
                        const isCurrent = activeStep === index;
                        return (
                          <motion.img
                            key={step.id}
                            src={step.image}
                            alt={step.imageAlt}
                            className="lp-story-layer-img"
                            aria-hidden={!isCurrent}
                            initial={false}
                            animate={{
                              opacity: isCurrent ? 1 : 0,
                              scale: isCurrent ? 1 : 1.045,
                              clipPath: isCurrent
                                ? "circle(96% at 50% 50%)"
                                : "circle(16% at 50% 50%)",
                            }}
                            transition={{ duration: 0.56, ease: [0.22, 1, 0.36, 1] }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="lp-story-progress" role="tablist" aria-label="步骤切换进度">
                    {STORY_STEPS.map((step, index) => {
                      const isCurrent = activeStep === index;
                      const isPassed = index < activeStep;
                      return (
                        <button
                          key={step.id}
                          type="button"
                          role="tab"
                          aria-selected={isCurrent}
                          aria-label={step.tag}
                          className={`lp-story-progress-seg${isCurrent ? " is-active" : ""}${isPassed ? " is-passed" : ""}`}
                          onClick={() => setActiveStep(index)}
                        >
                          <span className="lp-story-progress-track">
                            <motion.span
                              className="lp-story-progress-fill"
                              initial={false}
                              animate={{ scaleX: isCurrent || isPassed ? 1 : 0 }}
                              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="lp-story-caption-bar">
                    <span className="lp-story-step-counter" aria-hidden="true">
                      <SpringNumberTicker value={activeStep + 1} padDigits={2} />
                      <span className="lp-story-step-sep">/</span>
                      <span className="lp-story-step-total">03</span>
                    </span>
                    <AnimatePresence mode="wait">
                      <motion.p
                        key={currentStory.id}
                        className="lp-story-caption"
                        initial={{ opacity: 0, y: 4, filter: "blur(3px)" }}
                        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                        exit={{ opacity: 0, y: -4, filter: "blur(3px)" }}
                        transition={{ duration: 0.28, ease: "easeOut" }}
                      >
                        {currentStory.caption}
                      </motion.p>
                    </AnimatePresence>
                  </div>
                </div>
              </div>

              <div className="lp-story-mobile-tabs" role="tablist" aria-label="切换三步体验说明">
                {STORY_STEPS.map((step, index) => {
                  const active = activeStep === index;
                  return (
                    <button
                      key={step.id}
                      type="button"
                      role="tab"
                      id={`lp-story-tab-${step.id}`}
                      aria-selected={active}
                      aria-controls={`lp-story-panel-${step.id}`}
                      className={`lp-story-mobile-tab${active ? " is-active" : ""}`}
                      onClick={() => setActiveStep(index)}
                    >
                      {step.tag}
                    </button>
                  );
                })}
              </div>

              <div className="lp-story-chapters">
                {STORY_STEPS.map((step, index) => {
                  const active = activeStep === index;
                  return (
                    <article
                      key={step.id}
                      id={`lp-story-panel-${step.id}`}
                      ref={(node) => {
                        stepRefs.current[index] = node;
                      }}
                      data-step-index={index}
                      className={`lp-story-chapter lp-ripple-host lp-spotlight-card${active ? " is-active" : ""}`}
                      onPointerMove={(event) => updateOpticalCard(event, 0, true)}
                      onMouseEnter={() => setActiveStep(index)}
                      onClick={(event) => {
                        spawnInkRipple(event, index === 1 ? "warm" : "celadon");
                        setActiveStep(index);
                        setStageRipple((prev) => ({ x: 0.52, y: 0.54, seq: prev.seq + 1 }));
                      }}
                    >
                      {active ? (
                        <motion.span
                          layoutId="lp-story-active-plate"
                          className={`lp-story-active-bg is-step-${index}`}
                          transition={{ type: "spring", stiffness: 320, damping: 28 }}
                          aria-hidden="true"
                        />
                      ) : null}
                      <div className="lp-story-chapter-content">
                        <span className="lp-story-tag">
                          <span className="lp-story-tag-dot" aria-hidden="true" />
                          <span>{step.tag}</span>
                        </span>
                        <h3 className="lp-story-chapter-title">{step.title}</h3>
                        <p className="lp-story-chapter-body">{step.body}</p>
                        <div className="lp-story-chapter-action">
                          {step.openQuick ? (
                            <button
                              type="button"
                              className="cp-btn cp-btn-secondary cp-btn-sm lp-ripple-host"
                              onClick={(event) => {
                                event.stopPropagation();
                                spawnInkRipple(event, "celadon");
                                setQuickOpen(true);
                              }}
                            >
                              {step.actionLabel}
                            </button>
                          ) : (
                            <AppLink
                              className="cp-btn cp-btn-secondary cp-btn-sm lp-ripple-host"
                              to={step.actionTo || "/companion/topic"}
                              onClick={(event) => {
                                event.stopPropagation();
                                spawnInkRipple(event, index === 1 ? "warm" : "celadon");
                              }}
                            >
                              {step.actionLabel}
                            </AppLink>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 第三屏：轻背景光带 + 3D 光学流光专题大卡 + 双色手账胶囊直达条 */}
          <section className="lp-section lp-portals-section" id="portals" aria-labelledby="lp-portals-heading">
            <span className="lp-portals-glow" aria-hidden="true" />
            <div className="lp-section-intro">
              <h2 id="lp-portals-heading" className="lp-section-title">
                从最顺手的入口开始
              </h2>
            </div>

            <div className="lp-portal-grid">
              {FEATURED_PORTALS.map((portal, index) => (
                <motion.div
                  key={portal.href}
                  className="lp-portal-slot lp-tilt-perspective"
                  initial={{ opacity: 0.88, y: 22, scale: 0.975 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: "some" }}
                  transition={{
                    duration: 0.52,
                    delay: index * 0.08,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <AppLink
                    to={portal.href}
                    className={`lp-portal-card lp-portal-card--editorial lp-spotlight-card lp-tilt-card lp-border-beam lp-ripple-host is-card-${index}`}
                    onPointerMove={(event) => updateOpticalCard(event, 6.2)}
                    onPointerLeave={resetOpticalCard}
                    onClick={(event) => spawnInkRipple(event, index === 1 ? "warm" : "celadon")}
                  >
                    <span className="lp-border-beam-ring" aria-hidden="true" />
                    <span className="lp-portal-sheen" aria-hidden="true" />
                    <div className="lp-portal-cover lp-portal-cover--watercolor">
                      <img src={portal.image} alt={portal.imageAlt} />
                    </div>
                    <div className="lp-portal-body">
                      <div className="lp-portal-head">
                        <h3 className="lp-portal-title">{portal.title}</h3>
                        <span className="lp-portal-badge">
                          {portal.badgeParts.map((part, pIdx) =>
                            part.type === "num" ? (
                              <SpringNumberTicker
                                key={`${portal.href}-n-${pIdx}`}
                                value={part.value}
                                rollOnScroll
                              />
                            ) : (
                              <span key={`${portal.href}-t-${pIdx}`}>{part.value}</span>
                            ),
                          )}
                        </span>
                      </div>
                      <p className="lp-portal-desc">{portal.desc}</p>
                      <span className="lp-portal-cta">
                        <span className="lp-portal-cta-text">{portal.cta}</span>
                        <PortalArrow />
                      </span>
                    </div>
                  </AppLink>
                </motion.div>
              ))}
            </div>

            <nav className="lp-quiet-strip" aria-label="其他常用入口">
              <AppLink
                className="lp-quiet-link lp-magnetic-pill lp-ripple-host is-celadon"
                to="/companion/training"
                onPointerMove={updateMagneticPill}
                onPointerLeave={resetMagneticPill}
                onClick={(event) => spawnInkRipple(event, "celadon")}
              >
                <span>84 张练习卡库</span>
              </AppLink>
              <AppLink
                className="lp-quiet-link lp-magnetic-pill lp-ripple-host is-warm"
                to="/companion/courses"
                onPointerMove={updateMagneticPill}
                onPointerLeave={resetMagneticPill}
                onClick={(event) => spawnInkRipple(event, "warm")}
              >
                <span>9 门音视频短课（24 支科普动画）</span>
              </AppLink>
              <AppLink
                className="lp-quiet-link lp-magnetic-pill lp-ripple-host is-celadon"
                to="/h5/triage"
                onPointerMove={updateMagneticPill}
                onPointerLeave={resetMagneticPill}
                onClick={(event) => spawnInkRipple(event, "celadon")}
              >
                <span>5 秒快速分诊</span>
              </AppLink>
              <AppLink
                className="lp-quiet-link lp-magnetic-pill lp-ripple-host is-warm"
                to="/h5/checkout"
                onPointerMove={updateMagneticPill}
                onPointerLeave={resetMagneticPill}
                onClick={(event) => spawnInkRipple(event, "warm")}
              >
                <span>养育压力模式图谱样张</span>
              </AppLink>
              <AppLink
                className="lp-quiet-link lp-magnetic-pill lp-ripple-host is-risk"
                to="/emergency"
                onPointerMove={updateMagneticPill}
                onPointerLeave={resetMagneticPill}
                onClick={(event) => spawnInkRipple(event, "warm")}
              >
                <span>紧急求助热线（12356 / 120 / 110 / 12338）</span>
              </AppLink>
            </nav>
          </section>

          {/* 第四屏：平滑物理手风琴 FAQ */}
          <section className="lp-section lp-section--last" id="faq" aria-labelledby="lp-faq-heading">
            <div className="cp-grid-2">
              <div>
                <h2 id="lp-faq-heading" className="lp-section-title">
                  开始之前，你可能想了解
                </h2>
                <div className="cp-row lp-faq-links">
                  <AppLink className="cp-text-link" to="/about-study">
                    研究参与说明
                  </AppLink>
                  <AppLink className="cp-text-link" to="/student">
                    学生支持性画像
                  </AppLink>
                </div>
              </div>

              <div className="lp-faq-list">
                {QUESTIONS.map(([question, answer], index) => {
                  const isOpen = openFaqIndex === index;
                  const panelId = `lp-faq-panel-${index}`;
                  return (
                    <div
                      key={question}
                      className={`lp-faq-item${isOpen ? " is-open" : ""}`}
                    >
                      <button
                        type="button"
                        className="lp-faq-trigger"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setOpenFaqIndex((prev) => (prev === index ? null : index))}
                      >
                        <span>{question}</span>
                        <FaqChevron open={isOpen} />
                      </button>
                      <div
                        id={panelId}
                        className={`lp-faq-collapse${isOpen ? " is-open" : ""}`}
                        aria-hidden={!isOpen}
                      >
                        <div className="lp-faq-collapse-inner">
                          <p>{answer}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      </main>

      <QuickCardModal open={quickOpen} onClose={() => setQuickOpen(false)} />
      <SiteFooter staffLink={STAFF_LINK} />
    </div>
  );
}
