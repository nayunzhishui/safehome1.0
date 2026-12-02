// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getAuthSessionRevision, getToken, getUser, subscribeAuthSession } from "../../services/authState";
import { CompanionMediaStrip } from "../../components/CompanionMediaStrip";
import { CompanionShell } from "../../components/CompanionShell";
import {
  CoolingCompassionWorkshop,
  FRIEND_PRESETS,
} from "../../components/topic/CoolingCompassionWorkshop";
import {
  MicroExperimentWorkshop,
  SAFE_EXPERIMENTS,
} from "../../components/topic/MicroExperimentWorkshop";
import { PhraseFlipWorkshop } from "../../components/topic/PhraseFlipWorkshop";
import {
  generateRefereeReply,
  REFEREE_PRESETS,
  RefereeMixerWorkshop,
} from "../../components/topic/RefereeMixerWorkshop";
import {
  INITIAL_NOW_SLICES,
  type PieSlice,
  type PieSnapshot,
  ValuePieWorkshop,
} from "../../components/topic/ValuePieWorkshop";
import { WritingFeedbackPanel } from "../../components/topic/WritingFeedbackPanel";
import {
  type CloudSyncStatus,
  type WorkshopCloudPatch,
  usePerfectionismCloudSync,
} from "../../components/topic/perfectionismCloudSync";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getPhraseLibrary,
  requestWritingFeedback,
  type PhraseSwapItem,
  type WritingFeedbackResponse,
} from "../../services/domains/contentLibraryApi";

type WorkshopKey = "pie" | "referee" | "experiment" | "up" | "phrases";

const WORKSHOP_KEYS: WorkshopKey[] = ["pie", "referee", "experiment", "up", "phrases"];

const PIE_SNAPSHOT_KEY = "safehome:web:topicPieSnapshots";
const TONIGHT_PHRASE_KEY = "safehome:web:tonightPhrases";
const TOPIC_LOGS_KEY = "safehome:web:topicPracticeLogs";

const WORKSHOP_META: Record<
  WorkshopKey,
  {
    label: string;
    scene: string;
    guideTitle: string;
    steps: string[];
    vagueExample: string;
    concreteExample: string;
    writeInstruction: string;
  }
> = {
  pie: {
    label: "自我价值饼图",
    scene: "养育完美主义",
    guideTitle: "自我价值饼图 · 看看日常角色占比",
    steps: [
      "在「现在的分配」里向外拖动任意扇区拉出观察，或拖动边缘圆点与滑块调节占比（总和自动保持 100%）。",
      "留意每一块目前在圆盘里占了多少空间，以及拉出不同角色时心里的直观感受。",
      "切到「想松动一点」，从你当前的分配出发微调比例，或试试「切开新一块」为自己留出一小块留白。",
    ],
    vagueExample: "我整天围着家里转，好累。",
    concreteExample: "刚才拉出「妈妈与养育」那块，发现平时绝大部分心思都放在这儿，孩子一顶嘴我整个人就慌；我想把「独处喘息」切出一小块。",
    writeInstruction: "在右侧写下 1–2 句：拉出某块或切开新块时你注意到了什么？今晚想先给哪一小块留 5 分钟？",
  },
  referee: {
    label: "内在裁判调音台",
    scene: "自责内疚",
    guideTitle: "内在裁判调音台 · 三步调小苛责音量",
    steps: [
      "先把刚才脑子里责备自己的原话放进卡片，点「温和语音引导」听一听它听起来有多急。",
      "把卡片从「我的心里」拖进或移入「内在裁判」收音机，再用推子把音量从 10 拧到 3 格附近。",
      "选一句或在右侧改写一句更贴近事实的友善回应，不必说大话，只说此刻站得住脚的话。",
    ],
    vagueExample: "我今天又没做好，很烦。",
    concreteExample: "九点半盯数学题没忍住声音大了，脑子里脱口骂“你真没耐心”。移到外面并拧到 3 格后，我想告诉自己：我只是太累了。",
    writeInstruction: "在右侧微调那句给自己的友善回应，写完即可获得即时回应并可选语音朗读。",
  },
  experiment: {
    label: "微瑕实验对照尺",
    scene: "养育完美主义",
    guideTitle: "微瑕实验对照尺 · 安全对照担心与实际",
    steps: [
      "从安全低后果清单挑 1 件留一点小瑕疵、也不会伤害安全或承诺的日常小事。",
      "标记事前「有多担心会出事」0–10，并在右侧如实记下那句最担心的预测。",
      "做完后（或回想最近一次类似小事），标记事后实际刻度并补写「实际发生了什么」。",
    ],
    vagueExample: "担心不好，后来还行。",
    concreteExample: "选了“客厅留一点乱”，本来担心家人会抱怨家里乱糟糟（担心 7）；实际大家吃完饭聊了会儿天，根本没人提客厅的事（实际 1）。",
    writeInstruction: "在右侧填完「担心会发生」和「实际发生了」两行，看看两行文字之间的真实落差。",
  },
  up: {
    label: "先降温，再对自己说",
    scene: "情绪失控",
    guideTitle: "先降温再书写 · 身体稳住后再安慰自己",
    steps: [
      "先拉情绪温度滑轨（8 分以上先停在 1 分钟着陆暂停卡），再在人体轮廓上点出紧绷部位。",
      "跟着动态呼吸圆环做 30 秒吸 4 秒 / 呼 6 秒，让身体先松开一点。",
      "在卡片正面写下你会怎么安慰好朋友，再点「翻看背面」把这句话留给自己，完成温柔三部曲。",
    ],
    vagueExample: "今天很焦虑，希望自己放松一点。",
    concreteExample: "刚才温度 8 分、胸口发紧，呼气 30 秒后降了一点。对好朋友我会说“你已经撑了一整天了”，翻到背面我也想这样告诉自己。",
    writeInstruction: "在左侧完成降温与翻卡书写，右侧可顺手补充一句具体情境后获取即时回应。",
  },
  phrases: {
    label: "气话换法翻卡",
    scene: "亲子沟通",
    guideTitle: "气话换法翻卡 · 先停三秒换一句顺口的话",
    steps: [
      "按家庭场景筛选最近最容易卡壳的一组话。",
      "点击卡片翻看背面：先看或听正面急躁脱口版，再换个温和说法听一遍稳住重说版。",
      "挑一句最顺口的点「收藏今晚试一句」，不必一次记很多句。",
    ],
    vagueExample: "以后要好好说话。",
    concreteExample: "今晚孩子磨蹭时，我想把“磨磨蹭蹭干什么呢”换成“我看你现在有点累，先写前两题休息五分钟好吗”。",
    writeInstruction: "翻完卡片后，可以在右侧记一句你今晚最想试的场景与那句话。",
  },
};

const EXTENDED_SCALE_GUIDES = [
  {
    id: "burnout" as const,
    worksheetId: "parental_burnout_pba",
    label: "养育耗竭自评导览",
    fallbackTitle: "养育耗竭自评导览",
    writingPrompt: "如需进一步了解近期的养育消耗状态，可以在微信小程序「心安处」的「测一测」里完成自评。",
  },
  {
    id: "compassion" as const,
    worksheetId: "self_compassion_scs_cn",
    label: "自我关怀自评导览",
    fallbackTitle: "自我关怀自评导览",
    writingPrompt: "如需了解日常对待自己的温和与苛责倾向，可以在微信小程序「心安处」的「测一测」里完成自评。",
  },
] as const;

type ExtendedGuideId = (typeof EXTENDED_SCALE_GUIDES)[number]["id"];

const SYNC_STATUS_TEXT: Record<CloudSyncStatus, string> = {
  guest: "登录后可与小程序同步本工坊记录，现在先保存在本机。",
  loading: "正在读取你在小程序里的工坊记录…",
  synced: "已与小程序同步",
  saving: "正在同步到云端…",
  offline: "暂未同步，已先保存在本机，联网后会自动补上。",
};

function scopedStorageKey(key: string, ownerUserId: string): string {
  return key + (ownerUserId ? ":user:" + encodeURIComponent(ownerUserId) : ":guest");
}

function loadJsonStorage<T>(key: string, fallback: T, ownerUserId: string): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(scopedStorageKey(key, ownerUserId));
    if (!raw) return fallback;
    const stored = JSON.parse(raw) as { owner_user_id: string; values: T };
    return stored.owner_user_id === ownerUserId ? stored.values : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key: string, value: unknown, ownerUserId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(scopedStorageKey(key, ownerUserId), JSON.stringify({ owner_user_id: ownerUserId, values: value }));
  } catch {
    // Ignore storage quota errors
  }
}

export function CompanionTopicPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const ownerUserId = getToken() ? getUser()?.id || "" : "";
  return <CompanionTopicContent key={ownerUserId} ownerUserId={ownerUserId} />;
}

function CompanionTopicContent({ ownerUserId }: { ownerUserId: string }) {
  const location = useLocationState();

  const initialWorkshop = useMemo<WorkshopKey>(() => {
    const params = new URLSearchParams(location.search || "");
    const w = params.get("workshop");
    if (w === "pie" || w === "referee" || w === "experiment" || w === "up" || w === "phrases") {
      return w;
    }
    return "pie";
  }, [location.search]);

  const [activeWorkshop, setActiveWorkshop] = useState<WorkshopKey>(initialWorkshop);

  // --- Workshop 1: Value Pie ---
  const [pieMode, setPieMode] = useState<"now" | "ease">("now");
  const [nowSlices, setNowSlices] = useState<PieSlice[]>(() =>
    INITIAL_NOW_SLICES.map((s) => ({ ...s })),
  );
  const [easeSlices, setEaseSlices] = useState<PieSlice[]>(() =>
    INITIAL_NOW_SLICES.map((s) => ({ ...s })),
  );
  const [easeEdited, setEaseEdited] = useState<boolean>(false);
  const [pieSnapshots, setPieSnapshots] = useState<PieSnapshot[]>(() =>
    loadJsonStorage<PieSnapshot[]>(PIE_SNAPSHOT_KEY, [], ownerUserId),
  );

  // --- First-screen collapsible reference example & bottom extended scale drawer ---
  const [guideOpen, setGuideOpen] = useState(false);
  const [extendedGuideOpen, setExtendedGuideOpen] = useState<boolean>(false);
  const [extendedScaleId, setExtendedScaleId] = useState<ExtendedGuideId>("burnout");

  // --- Workshop 2: Inner Referee ---
  const [refereeQuote, setRefereeQuote] = useState<string>(REFEREE_PRESETS[0]);
  const [refereeVolume, setRefereeVolume] = useState<number>(4);
  const [refereeCustomReply, setRefereeCustomReply] = useState<string>(generateRefereeReply(4));

  // --- Workshop 3: Micro Experiment ---
  const [expId, setExpId] = useState<string>(SAFE_EXPERIMENTS[0].id);
  const [worryScale, setWorryScale] = useState<number>(7);
  const [actualScale, setActualScale] = useState<number | null>(null);
  const [worryText, setWorryText] = useState<string>(SAFE_EXPERIMENTS[0].defaultWorry);
  const [actualText, setActualText] = useState<string>("");

  // --- Workshop 4: Cooling + Self-Compassion ---
  const [upTemp, setUpTemp] = useState<number>(6);
  const [bodyParts, setBodyParts] = useState<string[]>(["胸口发紧"]);
  const [friendText, setFriendText] = useState<string>(FRIEND_PRESETS[0]);
  const [flippedToSelf, setFlippedToSelf] = useState<boolean>(false);
  const [selfNotice, setSelfNotice] = useState<string>("");
  const [selfCommon, setSelfCommon] = useState<string>("很多正在带娃的妈妈，累到傍晚也会绷不住。");
  const [selfKind, setSelfKind] = useState<string>("");

  // --- Workshop 5: Phrase Flip Cards ---
  const [allSwaps, setAllSwaps] = useState<PhraseSwapItem[]>([]);
  const [tonightPhrases, setTonightPhrases] = useState<string[]>(() =>
    loadJsonStorage<string[]>(TONIGHT_PHRASE_KEY, [], ownerUserId),
  );

  // --- Right Pane: Shared Note + Backend Writing Feedback ---
  const [noteText, setNoteText] = useState("");
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackResult, setFeedbackResult] = useState<WritingFeedbackResponse | null>(null);
  const [feedbackSavedAt, setFeedbackSavedAt] = useState("");
  const [qualityGateActive, setQualityGateActive] = useState(false);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const submitSeqRef = useRef(0);
  const activeWorkshopRef = useRef(activeWorkshop);

  useEffect(() => {
    activeWorkshopRef.current = activeWorkshop;
  }, [activeWorkshop]);

  // --- 与小程序云同步（BE-16）：登录后拉取并合并，编辑停稳后写回 ---
  const applyCloudPatch = useCallback((patch: WorkshopCloudPatch) => {
    if (patch.nowSlices) setNowSlices(patch.nowSlices);
    if (typeof patch.refereeVolume === "number") setRefereeVolume(patch.refereeVolume);
    if (typeof patch.worryScale === "number") setWorryScale(patch.worryScale);
    if (patch.actualScale !== undefined) setActualScale(patch.actualScale);
    if (patch.expId !== undefined) setExpId(patch.expId);
    if (patch.worryText !== undefined) setWorryText(patch.worryText);
    if (patch.actualText !== undefined) setActualText(patch.actualText);
    if (patch.tonightPhrases) {
      setTonightPhrases(patch.tonightPhrases);
      saveJsonStorage(TONIGHT_PHRASE_KEY, patch.tonightPhrases, ownerUserId);
    }
  }, [ownerUserId]);
  const syncStatus = usePerfectionismCloudSync(
    { nowSlices, refereeVolume, worryScale, actualScale, expId, worryText, actualText, tonightPhrases },
    applyCloudPatch,
  );

  useEffect(() => {
    if (initialWorkshop === activeWorkshopRef.current) return;
    activeWorkshopRef.current = initialWorkshop;
    submitSeqRef.current += 1;
    setActiveWorkshop(initialWorkshop);
    setFeedbackLoading(false);
    setFeedbackResult(null);
    setFeedbackError("");
    setQualityGateActive(false);
    setGuideOpen(false);
  }, [initialWorkshop]);

  useEffect(() => {
    let active = true;
    getPhraseLibrary()
      .then((res) => {
        if (!active) return;
        setAllSwaps(Array.isArray(res.swaps) ? res.swaps : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const activeMeta = WORKSHOP_META[activeWorkshop];
  const currentSlices =
    pieMode === "now" ? nowSlices : easeEdited ? easeSlices : nowSlices;
  const activeExtendedScale =
    EXTENDED_SCALE_GUIDES.find((item) => item.id === extendedScaleId) || EXTENDED_SCALE_GUIDES[0];

  function handleChangePieMode(nextMode: "now" | "ease") {
    if (nextMode === "ease" && !easeEdited) {
      setEaseSlices(nowSlices.map((s) => ({ ...s })));
    }
    setPieMode(nextMode);
  }

  function handleChangeEaseSlices(action: React.SetStateAction<PieSlice[]>) {
    setEaseEdited(true);
    setEaseSlices((prev) => {
      const base = easeEdited ? prev : nowSlices.map((s) => ({ ...s }));
      return typeof action === "function" ? action(base) : action;
    });
  }

  function switchWorkshop(next: WorkshopKey) {
    activeWorkshopRef.current = next;
    submitSeqRef.current += 1;
    setActiveWorkshop(next);
    setFeedbackLoading(false);
    setFeedbackResult(null);
    setFeedbackError("");
    setQualityGateActive(false);
    setGuideOpen(false);
    const params = new URLSearchParams(location.search);
    if (next === "pie") params.delete("workshop");
    else params.set("workshop", next);
    const search = params.toString();
    navigate(`${location.pathname}${search ? `?${search}` : ""}${location.hash}`, {
      replace: true,
      preserveScroll: true,
    });
  }

  function handleWorkshopKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, key: WorkshopKey) {
    const index = WORKSHOP_KEYS.indexOf(key);
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        nextIndex = (index + 1) % WORKSHOP_KEYS.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        nextIndex = (index - 1 + WORKSHOP_KEYS.length) % WORKSHOP_KEYS.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = WORKSHOP_KEYS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = WORKSHOP_KEYS[nextIndex];
    switchWorkshop(next);
    document.getElementById(`cp-ws-tab-${next}`)?.focus();
  }

  function savePieSnapshot(note: string) {
    const summary = currentSlices.map((s) => `${s.label} ${s.pct}%`).join(" · ");
    const snap: PieSnapshot = {
      id: `snap-${Date.now()}`,
      savedAt: new Date().toLocaleString("zh-CN", { hour12: false }).slice(0, 16),
      modeLabel: pieMode === "now" ? "现在的分配" : "想松动一点",
      summary,
      note: note.trim(),
    };
    const next = [snap, ...pieSnapshots].slice(0, 6);
    setPieSnapshots(next);
    saveJsonStorage(PIE_SNAPSHOT_KEY, next, ownerUserId);
  }

  function toggleBodyPart(part: string) {
    setBodyParts((prev) =>
      prev.includes(part) ? prev.filter((item) => item !== part) : [...prev, part],
    );
  }

  function saveTonightPhrase(phrase: string) {
    const clean = phrase.trim().replace(/^[“"「『]+|[”"」』]+$/g, "").trim();
    if (!clean) return;
    const next = [clean, ...tonightPhrases.filter((p) => p.trim().replace(/^[“"「『]+|[”"」』]+$/g, "").trim() !== clean)].slice(0, 8);
    setTonightPhrases(next);
    saveJsonStorage(TONIGHT_PHRASE_KEY, next, ownerUserId);
  }

  function removeTonightPhrase(phrase: string) {
    const next = tonightPhrases.filter((p) => p !== phrase);
    setTonightPhrases(next);
    saveJsonStorage(TONIGHT_PHRASE_KEY, next, ownerUserId);
  }

  function composePrimarySubmissionText(): string {
    if (activeWorkshop === "pie") {
      if (noteText.trim()) return noteText.trim();
      const largest = [...currentSlices].sort((a, b) => b.pct - a.pct)[0];
      return `在自我价值饼图里，「${largest?.label || "妈妈与养育"}」目前占了 ${largest?.pct || 0}%。`;
    }
    if (activeWorkshop === "referee") {
      return `${refereeQuote}。音量调到 ${refereeVolume}/10，想对自己说：${refereeCustomReply} ${noteText}`.trim();
    }
    if (activeWorkshop === "experiment") {
      const chosen = SAFE_EXPERIMENTS.find((e) => e.id === expId) || SAFE_EXPERIMENTS[0];
      return `微瑕小实验「${chosen.label}」：担心 ${worryText}；实际 ${actualText || "准备体验"}。${noteText}`.trim();
    }
    if (activeWorkshop === "up") {
      return `${selfNotice} ${selfCommon} ${selfKind} ${noteText}`.trim() || `此刻情绪 ${upTemp} 分，${bodyParts.join("、")}`;
    }
    return noteText.trim() || (tonightPhrases[0] ? `今晚想试着说：${tonightPhrases[0]}` : "翻看了气话换法卡片，准备今晚先停三秒再开口。");
  }

  async function handleSubmitWorkshop(forceBypassQuality = false) {
    if (feedbackLoading) return;
    const reqSeq = ++submitSeqRef.current;
    const submittedWorkshop = activeWorkshop;
    const text = composePrimarySubmissionText();
    const moodScore =
      activeWorkshop === "up"
        ? upTemp
        : activeWorkshop === "experiment"
          ? worryScale
          : activeWorkshop === "referee"
            ? refereeVolume
            : undefined;

    if (activeWorkshop === "pie") {
      const largest = [...currentSlices].sort((a, b) => b.pct - a.pct)[0];
      savePieSnapshot(
        noteText || `注意到「${largest?.label || "妈妈与养育"}」当前占了 ${largest?.pct || 0}%。`,
      );
    }

    const existingLogs = loadJsonStorage<Array<Record<string, string>>>(TOPIC_LOGS_KEY, [], ownerUserId);
    const nextLogs = [
      {
        workshop: activeWorkshop,
        title: activeMeta.label,
        summary: text.slice(0, 80),
        savedAt: new Date().toISOString(),
      },
      ...existingLogs,
    ].slice(0, 12);
    saveJsonStorage(TOPIC_LOGS_KEY, nextLogs, ownerUserId);

    setFeedbackLoading(true);
    setFeedbackError("");
    setFeedbackResult(null);
    setQualityGateActive(false);
    try {
      const res = await requestWritingFeedback({
        text,
        scene: activeMeta.scene,
        mood_score: moodScore,
        context: { workshop: submittedWorkshop },
      });
      if (reqSeq !== submitSeqRef.current || activeWorkshopRef.current !== submittedWorkshop) return;

      const savedAt = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      setFeedbackResult(res);
      setFeedbackSavedAt(savedAt);
      setQualityGateActive(
        !forceBypassQuality &&
        !res.crisis_intercept &&
        Boolean(res.quality_check?.needs_gentle_followup) &&
        (noteText.trim().length > 0 || submittedWorkshop === "experiment" || submittedWorkshop === "up"),
      );
    } catch {
      if (reqSeq === submitSeqRef.current && activeWorkshopRef.current === submittedWorkshop) {
        setFeedbackError("暂时未能生成即时回应，你的观察已保存在本机，可稍后重试。");
      }
    } finally {
      if (reqSeq === submitSeqRef.current) setFeedbackLoading(false);
    }
  }

  return (
    <CompanionShell
      title="松动完美工坊"
      subtitle="高标准不是错，耗电的是把价值绑死在每件小事上。左侧动手体验，右侧记下 1–2 句即刻收到温和回应。"
    >
      {/* Top Topic Header */}
      <div className="cp-topic-sync-bar" role="status" aria-live="polite">
        <span className="cp-topic-sync-text">{SYNC_STATUS_TEXT[syncStatus]}</span>
        {syncStatus === "guest" ? (
          <AppLink to="/login?next=%2Fcompanion%2Ftopic" className="cp-text-link">
            去登录
          </AppLink>
        ) : null}
      </div>

      {/* 5 Workshop Tabs */}
      <div className="cp-workshop-switcher" role="tablist" aria-label="切换松动完美交互工坊">
        {WORKSHOP_KEYS.map((key) => {
          const meta = WORKSHOP_META[key];
          return (
            <button
              key={key}
              type="button"
              role="tab"
              id={`cp-ws-tab-${key}`}
              aria-controls="cp-ws-tabpanel"
              aria-selected={activeWorkshop === key}
              tabIndex={activeWorkshop === key ? 0 : -1}
              className={`cp-workshop-tab${activeWorkshop === key ? " is-active" : ""}`}
              onClick={() => switchWorkshop(key)}
              onKeyDown={(event) => handleWorkshopKeyDown(event, key)}
            >
              <span>{meta.label}</span>
            </button>
          );
        })}
      </div>

      {/* Top 3-Sentence Quick-Start Guide (Collapsible Writing Reference Examples) */}
      <details
        key={activeWorkshop}
        className="cp-guide-details"
        open={guideOpen}
        onToggle={(event) => setGuideOpen(event.currentTarget.open)}
      >
        <summary className="cp-guide-details-summary">
          <span>不知道怎么开始？查看「{activeMeta.label}」3 步指引与填写示例</span>
          <svg className="cp-topic-guide-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m5 7.5 5 5 5-5" />
          </svg>
        </summary>
        <div className="cp-stack-sm cp-topic-guide-body">
          <strong className="cp-topic-guide-title">{activeMeta.guideTitle}</strong>
          <ol className="cp-step-list">
            {activeMeta.steps.slice(0, 3).map((step, i) => (
              <li key={`${activeWorkshop}-step-${i}`} className="cp-step-item">
                <span className="cp-step-num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                <span className="cp-topic-guide-step">{step}</span>
              </li>
            ))}
          </ol>

          <div className="cp-stack-sm">
            <div className="cp-guide-compare">
              <div className="cp-guide-col">
                <span className="cp-help">偏笼统的写法</span>
                <span className="cp-topic-muted">{activeMeta.vagueExample}</span>
              </div>
              <div className="cp-guide-col">
                <span className="cp-help cp-topic-example-label">
                  具体可用的写法
                </span>
                <span className="cp-topic-example-text">{activeMeta.concreteExample}</span>
              </div>
            </div>
            <div className="cp-guide-prompt cp-row-between">
              <span>书写小提示：{activeMeta.writeInstruction}</span>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => {
                  setGuideOpen(false);
                  noteInputRef.current?.focus();
                }}
              >
                去右侧写一句
              </button>
            </div>
          </div>
        </div>
      </details>

      {/* Dual-Pane Workspace */}
      <div className="cp-topic-workspace" id="cp-ws-tabpanel" role="tabpanel" aria-labelledby={`cp-ws-tab-${activeWorkshop}`}>
        {/* LEFT PANE: Dedicated Interactive Workshop */}
        <div className="cp-stack">
          {activeWorkshop === "pie" && (
            <ValuePieWorkshop
              pieMode={pieMode}
              onChangePieMode={handleChangePieMode}
              nowSlices={nowSlices}
              easeSlices={easeSlices}
              easeEdited={easeEdited}
              onChangeNowSlices={setNowSlices}
              onChangeEaseSlices={handleChangeEaseSlices}
              onQuickSaveSnapshot={() =>
                savePieSnapshot(
                  noteText ||
                    `保存了「${pieMode === "now" ? "现在的分配" : "想松动一点"}」饼图分配。`,
                )
              }
            />
          )}

          {activeWorkshop === "referee" && (
            <RefereeMixerWorkshop
              quote={refereeQuote}
              onChangeQuote={setRefereeQuote}
              volume={refereeVolume}
              onChangeVolume={setRefereeVolume}
              reply={refereeCustomReply}
              onChangeReply={setRefereeCustomReply}
            />
          )}

          {activeWorkshop === "experiment" && (
            <MicroExperimentWorkshop
              expId={expId}
              onSelectExperiment={(id, defaultWorry) => {
                setExpId(id);
                setWorryText(defaultWorry);
              }}
              worryScale={worryScale}
              onChangeWorryScale={setWorryScale}
              actualScale={actualScale}
              onChangeActualScale={setActualScale}
              worryText={worryText}
              actualText={actualText}
            />
          )}

          {activeWorkshop === "up" && (
            <CoolingCompassionWorkshop
              upTemp={upTemp}
              onChangeUpTemp={setUpTemp}
              bodyParts={bodyParts}
              onToggleBodyPart={toggleBodyPart}
              friendText={friendText}
              onChangeFriendText={setFriendText}
              flippedToSelf={flippedToSelf}
              onFlipToSelf={setFlippedToSelf}
              selfNotice={selfNotice}
              onChangeSelfNotice={setSelfNotice}
              selfCommon={selfCommon}
              onChangeSelfCommon={setSelfCommon}
              selfKind={selfKind}
              onChangeSelfKind={setSelfKind}
            />
          )}

          {activeWorkshop === "phrases" && (
            <PhraseFlipWorkshop
              allSwaps={allSwaps}
              tonightPhrases={tonightPhrases}
              onSaveTonightPhrase={saveTonightPhrase}
              onRemoveTonightPhrase={removeTonightPhrase}
            />
          )}
        </div>

        {/* RIGHT PANE: Lightweight Writing + Backend Rule Feedback with Voice Readout */}
        <aside className="cp-card cp-stack" aria-label="轻量书写与即时回应">
          <div>
            <span className="cp-kicker">轻量书写 · 1 至 3 句即可</span>
            <h3 className="cp-card-title">记下此刻的一点观察</h3>
            <p className="cp-help cp-topic-writing-help">
              写完即可在原地看到镜映、模式命名与紧接一步 2 分钟小动作，并支持轻声语音播报。
            </p>
          </div>

          {activeWorkshop === "referee" && (
            <div className="cp-field">
              <label className="cp-label" htmlFor="referee-reply-edit">
                我想换一句对自己说（可直接微调）
              </label>
              <textarea
                id="referee-reply-edit"
                className="cp-textarea cp-topic-reply-input"
                value={refereeCustomReply}
                onChange={(e) => setRefereeCustomReply(e.target.value)}
              />
            </div>
          )}

          {activeWorkshop === "experiment" && (
            <div className="cp-stack-sm">
              <div className="cp-field">
                <label className="cp-label" htmlFor="exp-worry">
                  担心会发生
                </label>
                <input
                  id="exp-worry"
                  type="text"
                  className="cp-input"
                  value={worryText}
                  onChange={(e) => setWorryText(e.target.value)}
                  placeholder="比如：对方会觉得我敷衍"
                />
              </div>
              <div className="cp-field">
                <label className="cp-label" htmlFor="exp-actual">
                  实际发生了（做完后或回顾类似经历填写）
                </label>
                <input
                  id="exp-actual"
                  type="text"
                  className="cp-input"
                  value={actualText}
                  onChange={(e) => setActualText(e.target.value)}
                  placeholder="比如：大家照常吃饭，没人提起"
                />
              </div>
            </div>
          )}

          {activeWorkshop === "up" && (
            <div className="cp-card-soft cp-stack-sm">
              <span className="cp-help cp-topic-preview-label">
                当前自我关怀记录预览
              </span>
              <p className="cp-help cp-topic-preview-text">
                {flippedToSelf && (selfNotice || selfKind)
                  ? `看见：${selfNotice || "已标注情绪温度"} · 给自己：${selfKind || "待微调"}`
                  : "完成左侧翻卡后，你写给自己的三句话会自动汇总到这里一起保存。"}
              </p>
            </div>
          )}

          <div className="cp-field">
            <label className="cp-label" htmlFor="workshop-note">
              {activeWorkshop === "pie"
                ? "写一句你对这张饼图的观察（保存至本机）"
                : "补充一句具体情境（可选）"}
            </label>
            <textarea
              ref={noteInputRef}
              id="workshop-note"
              className="cp-textarea"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={
                activeWorkshop === "pie"
                  ? "例如：拉出「妈妈与养育」时心里很慌，今晚想先给「身体与休息」留出 10 分钟。"
                  : "写一句具体的小事或感受，不用追求完整。"
              }
            />
          </div>

          {/* Single Solid Primary Button on Page */}
          <button
            type="button"
            className="cp-btn cp-btn-primary cp-btn-full"
            disabled={feedbackLoading}
            onClick={() => void handleSubmitWorkshop(false)}
          >
            {feedbackLoading
              ? "正在生成即时回应…"
              : activeWorkshop === "pie"
                ? "保存饼图快照并看回应"
                : "保存并获取即时回应"}
          </button>

          {/* Backend-first + Local-fallback Writing Feedback Panel with Optional Voice Readout */}
          {feedbackError && (
            <div className="cp-topic-feedback-error" role="status">
              <p>{feedbackError}</p>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                disabled={feedbackLoading}
                onClick={() => void handleSubmitWorkshop(false)}
              >
                重试
              </button>
            </div>
          )}
          <WritingFeedbackPanel
            result={feedbackResult}
            savedAt={feedbackSavedAt}
            loading={feedbackLoading}
            showQualityGate={qualityGateActive}
            onFocusInput={() => {
              setQualityGateActive(false);
              noteInputRef.current?.focus();
            }}
            onContinueAnyway={() => setQualityGateActive(false)}
          />

          {/* Saved Local Pie Snapshots */}
          {activeWorkshop === "pie" && pieSnapshots.length > 0 && (
            <div className="cp-section-divider cp-stack-sm">
              <span className="cp-label">已保存的本机饼图快照</span>
              <div className="cp-timeline">
                {pieSnapshots.slice(0, 3).map((snap) => (
                  <div key={snap.id} className="cp-timeline-item">
                    <div>
                      <strong className="cp-topic-snapshot-title">{snap.modeLabel}</strong>
                      <p className="cp-help cp-topic-snapshot-summary">
                        {snap.summary}
                      </p>
                      {snap.note && (
                        <p className="cp-topic-snapshot-note">
                          {snap.note}
                        </p>
                      )}
                    </div>
                    <span className="cp-help">{snap.savedAt.slice(5)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* 底部折叠：养育耗竭与自我关怀自评导览（不向家长露出量表缩写或内部编号） */}
      <details className="cp-guide-box cp-topic-extend" onToggle={(e) => setExtendedGuideOpen(e.currentTarget.open)}>
        <summary className="cp-topic-extend-summary">
          <span>延伸了解：养育耗竭与自我关怀自评导览</span>
          <span className="cp-topic-extend-state">{extendedGuideOpen ? "收起导览" : "展开导览"}</span>
        </summary>

        {extendedGuideOpen && (
          <div className="cp-stack-sm cp-topic-extend-body">
            <p className="cp-help">
              以下导览用于介绍养育耗竭与自我关怀两类自评关注的方面，仅供延伸了解，并非上方交互工坊的操作教学。
            </p>
            <div className="cp-pills" role="group" aria-label="选择延伸导览">
              {EXTENDED_SCALE_GUIDES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`cp-pill${extendedScaleId === item.id ? " is-active" : ""}`}
                  aria-pressed={extendedScaleId === item.id}
                  onClick={() => setExtendedScaleId(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <CompanionMediaStrip
              worksheetId={activeExtendedScale.worksheetId}
              kicker="延伸自评导览"
              fallbackTitle={activeExtendedScale.fallbackTitle}
              writingPrompt={activeExtendedScale.writingPrompt}
              defaultExpanded={true}
            />
          </div>
        )}
      </details>

      <p className="cp-boundary-note">
        本专题工坊仅用于自我观察与日常情绪松动练习，不作评判或心理诊断；如出现持续痛苦或安全风险，请随时打开「<AppLink to="/emergency" className="cp-foot-risk-link">免费紧急求助</AppLink>」。
      </p>
    </CompanionShell>
  );
}
