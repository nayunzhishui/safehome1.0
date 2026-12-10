// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getAuthSessionRevision, getToken, getUser, subscribeAuthSession } from "../../services/authState";
import { CompanionShell } from "../../components/CompanionShell";
import {
  CoolingCompassionWorkshop,
  FRIEND_PRESETS,
} from "../../components/topic/CoolingCompassionWorkshop";
import {
  MicroExperimentWorkshop,
  SAFE_EXPERIMENTS,
} from "../../components/topic/MicroExperimentWorkshop";
import {
  normalizeUnifiedPhraseScene,
  PhraseFlipWorkshop,
} from "../../components/topic/PhraseFlipWorkshop";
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
  type CoolDownNoteRecord,
  type ExperimentRecord,
  type RefereeRewriteRecord,
  type WorkshopCloudPatch,
  normalizePhraseText,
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
const LEGACY_CUSTOM_SWAPS_KEY = "safehome:customPhraseSwaps";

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
    emptyHistoryCopy: string;
  }
> = {
  pie: {
    label: "自我价值饼图",
    scene: "养育完美主义",
    guideTitle: "自我价值饼图：看看日常角色占比",
    steps: [
      "在「现在的分配」里向外拖动任意扇区拉出观察，或拖动边缘圆点与滑块调节占比（总和自动保持 100%）。",
      "留意每一块目前在圆盘里占了多少空间，以及拉出不同角色时心里的直观感受。",
      "切到「想松动一点」，从你当前的分配出发微调比例，或试试「切开新一块」为自己留出一小块留白。",
    ],
    vagueExample: "我整天围着家里转，好累。",
    concreteExample: "刚才拉出「养育与陪伴」那块，发现平时绝大部分心思都放在这儿，孩子一顶嘴我整个人就慌；我想把「独处喘息」切出一小块。",
    writeInstruction: "在右侧写下 1–2 句：拉出某块或切开新块时你注意到了什么？今晚想先给哪一小块留 5 分钟？",
    emptyHistoryCopy: "保存第一张饼图快照后，你每次的角色分配与观察都会留在这里，方便回看松动变化。",
  },
  referee: {
    label: "内在裁判调音台",
    scene: "自责内疚",
    guideTitle: "内在裁判调音台：三步调小苛责音量",
    steps: [
      "先把刚才脑子里责备自己的原话放进卡片，点「语音引导」听一听它听起来有多急。",
      "把卡片从「脑海里」拖进或移入「屋角收音机」，再用推子把音量慢慢调到 3 格附近。",
      "选一句或在右侧改写一句更贴近事实的友善回应，不必说大话，只说此刻站得住脚的话。",
    ],
    vagueExample: "我今天又没做好，很烦。",
    concreteExample: "九点半盯数学题没忍住声音大了，脑子里脱口骂“你真没耐心”。移到外面并拧到 3 格后，我想告诉自己：我只是太累了。",
    writeInstruction: "在右侧微调那句给自己的友善回应，写完即可保存并获取即时回应。",
    emptyHistoryCopy: "把苛责声调低并保存回应后，最近 5 次改写记录会留在这里，下次自责时能直接回看。",
  },
  experiment: {
    label: "微瑕实验对照尺",
    scene: "养育完美主义",
    guideTitle: "微瑕实验对照尺：安全对照担心与实际",
    steps: [
      "自己写一件或从安全低后果清单挑 1 件留一点小瑕疵、也不会伤害安全或承诺的日常小事。",
      "标记事前「有多担心会出事」0–10，并在右侧如实记下那句最担心的预测。",
      "做完后（或回想最近一次类似小事），标记事后实际刻度并补写「实际发生了什么」，看看真实落差。",
    ],
    vagueExample: "担心不好，后来还行。",
    concreteExample: "选了“客厅留一点乱”，本来担心家人会抱怨家里乱糟糟（担心 7）；实际大家吃完饭聊了会儿天，根本没人提客厅的事（实际 1）。",
    writeInstruction: "在右侧填完「担心会发生」和「实际发生了」两行，保存后即可回看事前与事后落差。",
    emptyHistoryCopy: "保存微瑕小实验后，每次「事前担心 vs 实际发生」的真实落差都会留在这里，可随时点开补记事后结果。",
  },
  up: {
    label: "先降温，再对自己说",
    scene: "情绪失控",
    guideTitle: "先降温再书写：身体稳住后再安慰自己",
    steps: [
      "先拉情绪温度滑轨（8 分以上先停在 1 分钟着陆暂停卡），再在人体轮廓上点出紧绷部位。",
      "跟着动态呼吸圆环做 30 秒吸 4 秒 / 呼 6 秒，让身体先松开一点。",
      "在卡片正面写下你会怎么安慰好朋友，再翻到背面完成自我关怀三句话并保存。",
    ],
    vagueExample: "今天很焦虑，希望自己放松一点。",
    concreteExample: "刚才温度 8 分、胸口发紧，呼气 30 秒后降了一点。对好朋友我会说“你已经撑了一整天了”，翻到背面我也想这样告诉自己。",
    writeInstruction: "完成左侧降温与三步书写后，在右侧保存即可同步留档并获取即时回应。",
    emptyHistoryCopy: "保存一次降温与自我关怀三句话后，最近 5 条记录会留在这里，提醒自己曾经稳住过。",
  },
  phrases: {
    label: "气话换法翻卡",
    scene: "亲子沟通",
    guideTitle: "气话换法翻卡：先停三秒换一句顺口的话",
    steps: [
      "按家庭场景筛选最近最容易卡壳的一组话，也可以在下方写一张你家专属翻卡。",
      "点击卡片翻看背面：先看或听正面急躁脱口版，再换个温和说法听一遍稳住重说版。",
      "挑一句最顺口的点「收藏今晚试一句」，它会直接出现在右侧收藏清单里，方便一键复制。",
    ],
    vagueExample: "以后要好好说话。",
    concreteExample: "今晚孩子磨蹭时，我想把“磨磨蹭蹭干什么呢”换成“我看你现在有点累，先写前两题休息五分钟好吗”。",
    writeInstruction: "翻完卡片后，可以在右侧记一句你今晚最想试的场景与那句话。",
    emptyHistoryCopy: "在左侧写一张专属气话翻卡后，你定制的最近 5 张翻卡也会同步留在这里。",
  },
};

const SYNC_STATUS_SHORT: Record<CloudSyncStatus, string> = {
  guest: "暂存本机",
  loading: "读取记录中…",
  synced: "网页与小程序互通",
  saving: "正在同步…",
  offline: "暂存本机",
};

const WORKSHOP_TONE_TAG: Record<WorkshopKey, string> = {
  pie: "平稳复盘",
  referee: "自责发紧",
  experiment: "松动高标准",
  up: "先给身体降温",
  phrases: "换句顺口话",
};

function safeNormalizePhraseText(raw?: unknown): string {
  if (typeof normalizePhraseText === "function") {
    return normalizePhraseText(raw);
  }
  return String(raw || "")
    .trim()
    .replace(/^[“"「『]+|[”"」』]+$/g, "")
    .trim();
}

function safeNormalizePhraseScene(raw?: string | null): string {
  if (typeof normalizeUnifiedPhraseScene === "function") {
    return normalizeUnifiedPhraseScene(raw);
  }
  return String(raw || "").trim() || "亲子沟通";
}

function EmptyHistoryGlyph({ workshop }: { workshop: WorkshopKey }) {
  if (workshop === "pie") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <circle cx="18" cy="18" r="13" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.5 2.5" />
        <path d="M18 18V5A13 13 0 0 1 30.2 22.5L18 18Z" fill="var(--cp-teal-soft)" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="18" cy="18" r="4.5" fill="var(--cp-surface)" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (workshop === "referee") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect x="6" y="10" width="24" height="17" rx="4" fill="var(--cp-mist)" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="13.5" cy="18.5" r="3.5" stroke="currentColor" strokeWidth="1.3" />
        <path d="M21 15.5H26M21 18.5H26M21 21.5H24.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  if (workshop === "experiment") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path d="M7 13H29" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M7 23H21" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="25" cy="13" r="3" fill="var(--cp-warm-soft)" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="14" cy="23" r="3" fill="var(--cp-teal-soft)" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (workshop === "up") {
    return (
      <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <circle cx="18" cy="18" r="12" fill="var(--cp-mist)" stroke="currentColor" strokeWidth="1.3" strokeDasharray="3 3" />
        <circle cx="18" cy="18" r="6.5" fill="var(--cp-surface)" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }
  return (
    <svg className="cp-topic-empty-glyph" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect x="6" y="9" width="16" height="19" rx="3" fill="var(--cp-warm-bg)" stroke="currentColor" strokeWidth="1.3" />
      <rect x="14" y="8" width="16" height="19" rx="3" fill="var(--cp-mist)" stroke="currentColor" strokeWidth="1.4" />
      <path d="M18 15H26M18 19H24" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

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
    window.localStorage.setItem(
      scopedStorageKey(key, ownerUserId),
      JSON.stringify({ owner_user_id: ownerUserId, values: value }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function loadLegacyCustomSwaps(): PhraseSwapItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_CUSTOM_SWAPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.raw_phrase === "string" && typeof item.better_phrase === "string")
      .map((item, idx) => ({
        id: String(item.id || `custom-legacy-${idx}`),
        scene: safeNormalizePhraseScene(item.scene),
        raw_phrase: safeNormalizePhraseText(item.raw_phrase),
        child_reaction:
          typeof item.child_reaction === "string" && item.child_reaction.trim()
            ? item.child_reaction.trim()
            : "你为自己定制的气话换法翻卡，可随时翻面回看或收藏。",
        better_phrase: safeNormalizePhraseText(item.better_phrase),
      }))
      .slice(0, 30);
  } catch {
    return [];
  }
}

function formatNowStamp(): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

function formatDisplayStamp(raw?: string): string {
  const clean = String(raw || "").trim();
  if (!clean) return "已保存";
  if (clean.length >= 16 && /^\d{4}[-/]/.test(clean)) {
    return clean.slice(5, 16);
  }
  return clean.slice(0, 16);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(clean);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = clean;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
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

  // --- Panel-header inline collapsible guide ---
  const [guideOpen, setGuideOpen] = useState(false);

  // --- Workshop 2: Inner Referee ---
  const [refereeQuote, setRefereeQuote] = useState<string>(REFEREE_PRESETS[0]);
  const [refereeVolume, setRefereeVolume] = useState<number>(4);
  const [refereeCustomReply, setRefereeCustomReply] = useState<string>(generateRefereeReply(4));
  const [refereeRewrites, setRefereeRewrites] = useState<RefereeRewriteRecord[]>([]);

  // --- Workshop 3: Micro Experiment ---
  const [expId, setExpId] = useState<string>(SAFE_EXPERIMENTS[0].id);
  const [customExpLabel, setCustomExpLabel] = useState<string>("");
  const [worryScale, setWorryScale] = useState<number>(7);
  const [actualScale, setActualScale] = useState<number | null>(null);
  const [worryText, setWorryText] = useState<string>(SAFE_EXPERIMENTS[0].defaultWorry);
  const [actualText, setActualText] = useState<string>("");
  const [experimentRecords, setExperimentRecords] = useState<ExperimentRecord[]>([]);

  // --- Workshop 4: Cooling + Self-Compassion ---
  const [upTemp, setUpTemp] = useState<number>(6);
  const [bodyParts, setBodyParts] = useState<string[]>(["胸口发紧"]);
  const [friendText, setFriendText] = useState<string>(FRIEND_PRESETS[0]);
  const [flippedToSelf, setFlippedToSelf] = useState<boolean>(false);
  const [selfNotice, setSelfNotice] = useState<string>("");
  const [selfCommon, setSelfCommon] = useState<string>("很多正在带娃的家长，累到傍晚也会绷不住。");
  const [selfKind, setSelfKind] = useState<string>("");
  const [coolDownNotes, setCoolDownNotes] = useState<CoolDownNoteRecord[]>([]);

  // --- Workshop 5: Phrase Flip Cards ---
  const [allSwaps, setAllSwaps] = useState<PhraseSwapItem[]>([]);
  const [customSwaps, setCustomSwaps] = useState<PhraseSwapItem[]>(() => loadLegacyCustomSwaps());
  const [tonightPhrases, setTonightPhrases] = useState<string[]>(() =>
    loadJsonStorage<string[]>(TONIGHT_PHRASE_KEY, [], ownerUserId),
  );

  // --- Right Pane: Shared Note, Copy Feedback & Backend Writing Feedback ---
  const [noteText, setNoteText] = useState("");
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackResult, setFeedbackResult] = useState<WritingFeedbackResponse | null>(null);
  const [feedbackSavedAt, setFeedbackSavedAt] = useState("");
  const [qualityGateActive, setQualityGateActive] = useState(false);
  const [releasePulseSeq, setReleasePulseSeq] = useState(0);
  const [copiedKey, setCopiedKey] = useState("");
  const copyTimerRef = useRef<number | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const submitSeqRef = useRef(0);
  const activeWorkshopRef = useRef(activeWorkshop);

  useEffect(() => {
    activeWorkshopRef.current = activeWorkshop;
  }, [activeWorkshop]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // --- 5 工坊统一云同步（GET/POST /api/perfectionism/state） ---
  const applyCloudPatch = useCallback(
    (patch: WorkshopCloudPatch) => {
      if (patch.nowSlices) setNowSlices(patch.nowSlices);
      if (patch.easeSlices) setEaseSlices(patch.easeSlices);
      if (typeof patch.easeEdited === "boolean") setEaseEdited(patch.easeEdited);
      if (patch.pieSnapshots !== undefined) {
        setPieSnapshots(patch.pieSnapshots);
        saveJsonStorage(PIE_SNAPSHOT_KEY, patch.pieSnapshots, ownerUserId);
      }
      if (typeof patch.refereeVolume === "number") setRefereeVolume(patch.refereeVolume);
      if (patch.refereeRewrites !== undefined) setRefereeRewrites(patch.refereeRewrites);
      if (typeof patch.worryScale === "number") setWorryScale(patch.worryScale);
      if (patch.actualScale !== undefined) setActualScale(patch.actualScale);
      if (patch.expId !== undefined) setExpId(patch.expId);
      if (patch.worryText !== undefined) setWorryText(patch.worryText);
      if (patch.actualText !== undefined) setActualText(patch.actualText);
      if (patch.experimentRecords !== undefined) setExperimentRecords(patch.experimentRecords);
      if (typeof patch.upTemp === "number") setUpTemp(patch.upTemp);
      if (patch.coolDownNotes !== undefined) setCoolDownNotes(patch.coolDownNotes);
      if (patch.customSwaps !== undefined) {
        setCustomSwaps(
          patch.customSwaps.map((item) => ({
            ...item,
            scene: safeNormalizePhraseScene(item.scene),
          })),
        );
      }
      if (patch.tonightPhrases !== undefined) {
        setTonightPhrases(patch.tonightPhrases);
        saveJsonStorage(TONIGHT_PHRASE_KEY, patch.tonightPhrases, ownerUserId);
      }
    },
    [ownerUserId],
  );

  const syncStatus = usePerfectionismCloudSync(
    {
      nowSlices,
      easeSlices,
      easeEdited,
      pieSnapshots,
      refereeVolume,
      refereeRewrites,
      worryScale,
      actualScale,
      expId,
      worryText,
      actualText,
      experimentRecords,
      upTemp,
      coolDownNotes,
      customSwaps,
      tonightPhrases,
    },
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

  const recentCustomExpLabels = useMemo(() => {
    const labels: string[] = [];
    for (const rec of experimentRecords) {
      if (rec.exp_id === "custom" && rec.label.trim() && !labels.includes(rec.label.trim())) {
        labels.push(rec.label.trim());
      }
    }
    return labels.slice(0, 6);
  }, [experimentRecords]);

  const handleCopyInline = useCallback(async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    if (typeof window !== "undefined") {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? "" : prev));
        copyTimerRef.current = null;
      }, 2000);
    }
  }, []);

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
    if (typeof navigate === "function") {
      navigate(`${location.pathname || "/companion/topic"}${search ? `?${search}` : ""}${location.hash || ""}`, {
        replace: true,
        preserveScroll: true,
      });
    }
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
    const summary = currentSlices.map((s) => `${s.label} ${s.pct}%`).join("、");
    const snap: PieSnapshot = {
      id: `snap-${Date.now()}`,
      savedAt: formatNowStamp(),
      modeLabel: pieMode === "now" ? "现在的分配" : "想松动一点",
      summary,
      note: note.trim(),
    };
    const next = [snap, ...pieSnapshots].slice(0, 20);
    setPieSnapshots(next);
    saveJsonStorage(PIE_SNAPSHOT_KEY, next, ownerUserId);
  }

  function toggleBodyPart(part: string) {
    setBodyParts((prev) =>
      prev.includes(part) ? prev.filter((item) => item !== part) : [...prev, part],
    );
  }

  function handleAddCustomSwap(item: PhraseSwapItem) {
    const normalized: PhraseSwapItem = {
      ...item,
      scene: safeNormalizePhraseScene(item.scene),
      raw_phrase: safeNormalizePhraseText(item.raw_phrase),
      better_phrase: safeNormalizePhraseText(item.better_phrase),
    };
    setCustomSwaps((prev) => [normalized, ...prev.filter((s) => s.id !== normalized.id)].slice(0, 30));
  }

  function handleDeleteCustomSwap(id: string) {
    setCustomSwaps((prev) => prev.filter((s) => s.id !== id));
  }

  function saveTonightPhrase(phrase: string) {
    const clean = safeNormalizePhraseText(phrase);
    if (!clean) return;
    const exists = tonightPhrases.some((p) => safeNormalizePhraseText(p) === clean);
    const next = exists
      ? tonightPhrases.filter((p) => safeNormalizePhraseText(p) !== clean)
      : [clean, ...tonightPhrases].slice(0, 30);
    setTonightPhrases(next);
    saveJsonStorage(TONIGHT_PHRASE_KEY, next, ownerUserId);
  }

  function removeTonightPhrase(phrase: string) {
    const clean = safeNormalizePhraseText(phrase);
    const next = tonightPhrases.filter((p) => safeNormalizePhraseText(p) !== clean);
    setTonightPhrases(next);
    saveJsonStorage(TONIGHT_PHRASE_KEY, next, ownerUserId);
  }

  function handleRestoreExperiment(rec: ExperimentRecord) {
    setExpId(rec.exp_id || "custom");
    if (rec.exp_id === "custom") {
      setCustomExpLabel(rec.label);
    }
    setWorryScale(rec.worry_scale);
    setActualScale(rec.actual_scale);
    setWorryText(rec.worry);
    setActualText(rec.actual);
  }

  function composePrimarySubmissionText(): string {
    if (activeWorkshop === "pie") {
      if (noteText.trim()) return noteText.trim();
      const largest = [...currentSlices].sort((a, b) => b.pct - a.pct)[0];
      return `在自我价值饼图里，「${largest?.label || "养育与陪伴"}」目前占了 ${largest?.pct || 0}%。`;
    }
    if (activeWorkshop === "referee") {
      return `${refereeQuote}。音量调到 ${refereeVolume}/10，想对自己说：${refereeCustomReply} ${noteText}`.trim();
    }
    if (activeWorkshop === "experiment") {
      const chosenLabel =
        expId === "custom"
          ? customExpLabel.trim() || "自定义低后果小事"
          : (SAFE_EXPERIMENTS.find((e) => e.id === expId) || SAFE_EXPERIMENTS[0]).label;
      return `微瑕小实验「${chosenLabel}」：担心 ${worryText}；实际 ${actualText || "准备体验"}。${noteText}`.trim();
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
    const stamp = formatNowStamp();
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
        noteText || `注意到「${largest?.label || "养育与陪伴"}」当前占了 ${largest?.pct || 0}%。`,
      );
    } else if (activeWorkshop === "referee") {
      const rec: RefereeRewriteRecord = {
        id: `ref-${Date.now()}`,
        quote: refereeQuote.trim(),
        volume: refereeVolume,
        reply: refereeCustomReply.trim(),
        note: noteText.trim(),
        savedAt: stamp,
      };
      setRefereeRewrites((prev) => [rec, ...prev].slice(0, 20));
    } else if (activeWorkshop === "experiment") {
      const chosenLabel =
        expId === "custom"
          ? customExpLabel.trim() || "我自定义的低后果小事"
          : (SAFE_EXPERIMENTS.find((e) => e.id === expId) || SAFE_EXPERIMENTS[0]).label;
      const rec: ExperimentRecord = {
        id: `exp-${Date.now()}`,
        source: "web",
        exp_id: expId,
        label: chosenLabel,
        worry: worryText.trim(),
        actual: actualText.trim(),
        worry_scale: worryScale,
        actual_scale: actualScale,
        note: noteText.trim(),
        savedAt: stamp,
      };
      setExperimentRecords((prev) => [rec, ...prev].slice(0, 20));
    } else if (activeWorkshop === "up") {
      const rec: CoolDownNoteRecord = {
        id: `cool-${Date.now()}`,
        temp: upTemp,
        body_parts: [...bodyParts],
        friend_text: friendText.trim(),
        self_notice: selfNotice.trim() || `此刻情绪在 ${upTemp} 分`,
        self_common: selfCommon.trim(),
        self_kind: selfKind.trim() || friendText.trim(),
        note: noteText.trim(),
        savedAt: stamp,
      };
      setCoolDownNotes((prev) => [rec, ...prev].slice(0, 20));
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
      if (!res.crisis_intercept && !(submittedWorkshop === "up" && upTemp >= 8)) {
        setReleasePulseSeq((seq) => seq + 1);
      }
      setQualityGateActive(
        !forceBypassQuality &&
          !res.crisis_intercept &&
          Boolean(res.quality_check?.needs_gentle_followup) &&
          (noteText.trim().length > 0 || submittedWorkshop === "experiment" || submittedWorkshop === "up"),
      );
    } catch {
      if (reqSeq === submitSeqRef.current && activeWorkshopRef.current === submittedWorkshop) {
        setFeedbackError("暂时未能生成即时回应，你的记录已保存，可稍后重试。");
      }
    } finally {
      if (reqSeq === submitSeqRef.current) setFeedbackLoading(false);
    }
  }

  // Inline Guide Trigger & Drawer passed into every workshop panel header
  const guideTrigger = (
    <button
      type="button"
      className={`cp-ws-guide-trigger${guideOpen ? " is-open" : ""}`}
      aria-expanded={guideOpen}
      aria-controls={`cp-ws-guide-${activeWorkshop}`}
      onClick={() => setGuideOpen((prev) => !prev)}
    >
      <span>玩法示例</span>
      <svg className="cp-ws-guide-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="m5 7.5 5 5 5-5" />
      </svg>
    </button>
  );

  const guideDrawer = guideOpen ? (
    <div id={`cp-ws-guide-${activeWorkshop}`} className="cp-ws-guide-drawer">
      <div className="cp-row-between">
        <strong className="cp-topic-guide-title">{activeMeta.guideTitle}</strong>
        <button
          type="button"
          className="cp-btn cp-btn-ghost cp-btn-sm"
          onClick={() => setGuideOpen(false)}
        >
          收起
        </button>
      </div>
      <ol className="cp-step-list">
        {activeMeta.steps.slice(0, 3).map((step, i) => (
          <li key={`${activeWorkshop}-step-${i}`} className="cp-step-item">
            <span className="cp-step-num cp-tabular" aria-hidden="true">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="cp-topic-guide-step">{step}</span>
          </li>
        ))}
      </ol>

      <div className="cp-guide-compare">
        <div className="cp-guide-col">
          <span className="cp-help">偏笼统的写法</span>
          <span className="cp-topic-muted">{activeMeta.vagueExample}</span>
        </div>
        <div className="cp-guide-col">
          <span className="cp-help cp-topic-example-label">具体可用的写法</span>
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
  ) : null;

  const activeHistoryCount =
    activeWorkshop === "pie"
      ? pieSnapshots.length
      : activeWorkshop === "referee"
        ? refereeRewrites.length
        : activeWorkshop === "experiment"
          ? experimentRecords.length
          : activeWorkshop === "up"
            ? coolDownNotes.length
            : customSwaps.length;

  // Never show decorative illustration in high-stress heat state (>=8) or crisis intercept
  const allowEmptySpotArt = !(
    (activeWorkshop === "up" && upTemp >= 8) ||
    Boolean(feedbackResult?.crisis_intercept)
  );

  const largestSlice = useMemo(
    () => [...currentSlices].sort((a, b) => b.pct - a.pct)[0] || null,
    [currentSlices],
  );

  return (
    <CompanionShell title="松动完美工坊">
      {/* Slim Single-Row Scrollable Workshop Bar + State Routing Hint */}
      <div className="cp-topic-header-wrap">
        <div className="cp-topic-bar">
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
                  <span className="cp-workshop-tab-cue">{WORKSHOP_TONE_TAG[key]}</span>
                </button>
              );
            })}
          </div>

          <div className={`cp-topic-sync-badge is-${syncStatus}`} role="status" aria-live="polite">
            <span className="cp-topic-sync-dot" aria-hidden="true" />
            <span>{SYNC_STATUS_SHORT[syncStatus]}</span>
            {syncStatus === "guest" ? (
              <AppLink to="/login?next=%2Fcompanion%2Ftopic" className="cp-topic-sync-login">
                去登录
              </AppLink>
            ) : null}
          </div>
        </div>
        <p className="cp-topic-routing-hint">
          此刻发紧先选「先降温」或「调音台」，平稳时再试「饼图」「微瑕实验」与「气话翻卡」
        </p>
      </div>

      {/* Dual-Pane Workspace */}
      <div
        className="cp-topic-workspace"
        id="cp-ws-tabpanel"
        role="tabpanel"
        aria-labelledby={`cp-ws-tab-${activeWorkshop}`}
      >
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
              guideTrigger={guideTrigger}
              guideDrawer={guideDrawer}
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
              guideTrigger={guideTrigger}
              guideDrawer={guideDrawer}
            />
          )}

          {activeWorkshop === "experiment" && (
            <MicroExperimentWorkshop
              expId={expId}
              customExpLabel={customExpLabel}
              onChangeCustomExpLabel={setCustomExpLabel}
              onSelectExperiment={(id, defaultWorry) => {
                setExpId(id);
                if (id !== "custom" || defaultWorry) setWorryText(defaultWorry);
              }}
              worryScale={worryScale}
              onChangeWorryScale={setWorryScale}
              actualScale={actualScale}
              onChangeActualScale={setActualScale}
              worryText={worryText}
              actualText={actualText}
              recentCustomLabels={recentCustomExpLabels}
              guideTrigger={guideTrigger}
              guideDrawer={guideDrawer}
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
              guideTrigger={guideTrigger}
              guideDrawer={guideDrawer}
            />
          )}

          {activeWorkshop === "phrases" && (
            <PhraseFlipWorkshop
              allSwaps={allSwaps}
              customSwaps={customSwaps}
              onAddCustomSwap={handleAddCustomSwap}
              onDeleteCustomSwap={handleDeleteCustomSwap}
              tonightPhrases={tonightPhrases}
              onSaveTonightPhrase={saveTonightPhrase}
              onRemoveTonightPhrase={removeTonightPhrase}
              guideTrigger={guideTrigger}
              guideDrawer={guideDrawer}
            />
          )}
        </div>

        {/* RIGHT PANE: Sticky Inspector Panel (Write + Instant Feedback + Tonight Phrases + Recent 5 History) */}
        <aside className="cp-card cp-stack cp-topic-aside-sticky cp-topic-aside-host" aria-label="记下此刻与记录回看">
          {allowEmptySpotArt && releasePulseSeq > 0 ? (
            <div key={releasePulseSeq} className="cp-topic-release-burst" aria-hidden="true">
              <span className="cp-topic-release-dot d1" />
              <span className="cp-topic-release-dot d2" />
              <span className="cp-topic-release-dot d3" />
              <span className="cp-topic-release-dot d4" />
              <span className="cp-topic-release-dot d5" />
              <span className="cp-topic-release-dot d6" />
              <span className="cp-topic-release-dot d7" />
              <span className="cp-topic-release-dot d8" />
            </div>
          ) : null}

          <div className="cp-topic-aside-head">
            <div className="cp-topic-aside-title-wrap">
              <h3 className="cp-card-title">记下此刻</h3>
              {allowEmptySpotArt ? (
                <svg
                  className="cp-topic-brush-line"
                  viewBox="0 0 140 10"
                  fill="none"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3 6.5 C34 2.8, 86 2.6, 136 5.6"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                  />
                </svg>
              ) : null}
            </div>
            <div className="cp-topic-live-sync cp-tabular" aria-live="polite">
              {activeWorkshop === "pie" && (
                <span>
                  当前{pieMode === "now" ? "分配" : "想松动"}共 {currentSlices.length} 块，最大占比为「
                  {largestSlice?.label || ""}」{largestSlice?.pct || 0}%
                </span>
              )}
              {activeWorkshop === "referee" && (
                <span>当前内在裁判音量：{refereeVolume} / 10</span>
              )}
              {activeWorkshop === "experiment" && (
                <span>
                  事前担心 {worryScale} 分
                  {actualScale !== null
                    ? `，事后实际 ${actualScale} 分${worryScale > actualScale ? `（轻了 ${worryScale - actualScale} 分）` : ""}`
                    : "，待标记事后实际"}
                </span>
              )}
              {activeWorkshop === "up" && (
                <span>
                  当前情绪温度：{upTemp} / 10
                  {bodyParts.length > 0 ? `，紧绷处：${bodyParts.join("、")}` : ""}
                </span>
              )}
              {activeWorkshop === "phrases" && (
                <span>已收藏今晚想试的话 {tonightPhrases.length} 句，自建翻卡 {customSwaps.length} 张</span>
              )}
            </div>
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
            <div className="cp-topic-up-preview">
              <span className="cp-help cp-topic-preview-label">自我关怀三句话预览</span>
              <p className="cp-help cp-topic-preview-text">
                {flippedToSelf && (selfNotice || selfKind)
                  ? `觉察：${selfNotice || "已标注情绪温度"}；善待自己：${selfKind || "待微调"}`
                  : "完成左侧翻卡后，你写给自己的三句话会自动汇总到这里一起保存。"}
              </p>
            </div>
          )}

          <div className="cp-field">
            <label className="cp-label" htmlFor="workshop-note">
              {activeWorkshop === "pie"
                ? "写一句你对这张饼图的观察"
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
                  ? "例如：拉出「养育与陪伴」时心里很慌，今晚想先给「身体与休息」留出 10 分钟。"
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

          {/* 「今晚试一句」收藏清单（完整原句 + 一键复制 + 移出） */}
          {(activeWorkshop === "phrases" || tonightPhrases.length > 0) && (
            <section className="cp-section-divider cp-stack-sm" aria-label="今晚试一句收藏清单">
              <div className="cp-row-between">
                <span className="cp-label">「今晚试一句」收藏清单</span>
                <span className="cp-help cp-tabular">{tonightPhrases.length} 句</span>
              </div>
              {tonightPhrases.length === 0 ? (
                <p className="cp-help">
                  翻到稳住重说版后点「收藏今晚试一句」，完整句子会留在这里，随时可一键复制。
                </p>
              ) : (
                <div className="cp-topic-tonight-list">
                  {tonightPhrases.slice(0, 8).map((phrase, idx) => {
                    const key = `tonight-${idx}-${phrase.slice(0, 12)}`;
                    const clean = safeNormalizePhraseText(phrase);
                    return (
                      <div key={`${idx}-${clean}`} className="cp-topic-tonight-item">
                        <p className="cp-topic-tonight-text">“{clean}”</p>
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            aria-live="polite"
                            onClick={() => void handleCopyInline(key, clean)}
                          >
                            {copiedKey === key ? "已复制" : "复制"}
                          </button>
                          <button
                            type="button"
                            className="cp-topic-inline-action is-muted"
                            onClick={() => removeTonightPhrase(clean)}
                          >
                            移出
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 「最近 5 条记录回看」：5 工坊专属回看区 */}
          <section className="cp-section-divider cp-stack-sm" aria-label="最近 5 条记录回看">
            <div className="cp-row-between">
              <span className="cp-label">最近 5 条记录回看</span>
              <span className="cp-help cp-tabular">
                {activeHistoryCount > 0 ? `共 ${activeHistoryCount} 条` : "暂无记录"}
              </span>
            </div>

            {activeHistoryCount === 0 ? (
              <div className="cp-topic-history-empty">
                {allowEmptySpotArt ? <EmptyHistoryGlyph workshop={activeWorkshop} /> : null}
                <p className="cp-help">{activeMeta.emptyHistoryCopy}</p>
              </div>
            ) : (
              <div className="cp-topic-history-list">
                {activeWorkshop === "pie" &&
                  pieSnapshots.slice(0, 5).map((snap) => (
                    <div key={snap.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title">{snap.modeLabel}</strong>
                        <span className="cp-help cp-tabular">{formatDisplayStamp(snap.savedAt)}</span>
                      </div>
                      <p className="cp-help cp-topic-snapshot-summary">{snap.summary}</p>
                      {snap.note ? <p className="cp-topic-snapshot-note">{snap.note}</p> : null}
                    </div>
                  ))}

                {activeWorkshop === "referee" &&
                  refereeRewrites.slice(0, 5).map((rec) => {
                    const key = `hist-ref-${rec.id}`;
                    return (
                      <div key={rec.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title cp-tabular">
                            音量 {rec.volume} / 10
                          </strong>
                          <span className="cp-help cp-tabular">{formatDisplayStamp(rec.savedAt)}</span>
                        </div>
                        {rec.quote ? (
                          <p className="cp-help cp-topic-snapshot-summary">原句：{rec.quote}</p>
                        ) : null}
                        <p className="cp-topic-snapshot-note">回应：{rec.reply}</p>
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => void handleCopyInline(key, rec.reply)}
                          >
                            {copiedKey === key ? "已复制回应" : "复制回应"}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                {activeWorkshop === "experiment" &&
                  experimentRecords.slice(0, 5).map((rec) => {
                    const gap = rec.actual_scale !== null ? rec.worry_scale - rec.actual_scale : null;
                    return (
                      <div key={rec.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title">{rec.label}</strong>
                          <span className="cp-help cp-tabular">{formatDisplayStamp(rec.savedAt)}</span>
                        </div>
                        <p className="cp-help cp-tabular cp-topic-history-delta">
                          {rec.actual_scale !== null
                            ? `担心 ${rec.worry_scale} → 实际 ${rec.actual_scale}${gap !== null && gap > 0 ? `（比预期轻 ${gap} 分）` : ""}`
                            : `事前担心 ${rec.worry_scale} / 10（待补记事后实际）`}
                        </p>
                        {rec.actual ? (
                          <p className="cp-topic-snapshot-note">实际：{rec.actual}</p>
                        ) : rec.worry ? (
                          <p className="cp-topic-snapshot-note">担心：{rec.worry}</p>
                        ) : null}
                        <div className="cp-topic-tonight-actions">
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => handleRestoreExperiment(rec)}
                          >
                            {rec.actual_scale === null ? "带入补记事后" : "回填对照"}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                {activeWorkshop === "up" &&
                  coolDownNotes.slice(0, 5).map((rec) => (
                    <div key={rec.id} className="cp-topic-history-item">
                      <div className="cp-row-between">
                        <strong className="cp-topic-snapshot-title cp-tabular">
                          情绪温度 {rec.temp} / 10
                        </strong>
                        <span className="cp-help cp-tabular">{formatDisplayStamp(rec.savedAt)}</span>
                      </div>
                      {rec.body_parts.length > 0 ? (
                        <p className="cp-help cp-topic-snapshot-summary">
                          身体紧绷：{rec.body_parts.join("、")}
                        </p>
                      ) : null}
                      <p className="cp-topic-snapshot-note">
                        {rec.self_kind || rec.self_notice || rec.note}
                      </p>
                    </div>
                  ))}

                {activeWorkshop === "phrases" &&
                  customSwaps.slice(0, 5).map((swap) => {
                    const key = `hist-swap-${swap.id}`;
                    const cleanBetter = safeNormalizePhraseText(swap.better_phrase);
                    return (
                      <div key={swap.id} className="cp-topic-history-item">
                        <div className="cp-row-between">
                          <strong className="cp-topic-snapshot-title">
                            {safeNormalizePhraseScene(swap.scene)}
                          </strong>
                          <button
                            type="button"
                            className="cp-topic-inline-action"
                            onClick={() => void handleCopyInline(key, cleanBetter)}
                          >
                            {copiedKey === key ? "已复制" : "复制换法"}
                          </button>
                        </div>
                        <p className="cp-help cp-topic-snapshot-summary">
                          原话：{safeNormalizePhraseText(swap.raw_phrase)}
                        </p>
                        <p className="cp-topic-snapshot-note">重说：{cleanBetter}</p>
                      </div>
                    );
                  })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* 底部无框编辑部延伸科普动画与自评目录 */}
      <section className="cp-topic-assess-strip" aria-label="延伸科普动画与支持性自评">
        <div className="cp-topic-assess-head">
          <h2>延伸科普动画与自评</h2>
          <div className="cp-row cp-row-tight">
            <AppLink className="cp-text-link" to="/companion/training">
              84 张练习卡
            </AppLink>
            <AppLink className="cp-text-link" to="/companion/courses?explainer=SA-10">
              24 支科普动画
            </AppLink>
            <AppLink className="cp-text-link" to="/assessment">
              全部 33 份量表
            </AppLink>
          </div>
        </div>
        <div className="cp-topic-assess-list cp-topic-assess-list--quad">
          <AppLink to="/companion/courses?explainer=SA-10" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">75 秒科普动画</span>
              <strong>完美主义高标准与不一致感</strong>
              <span>看清「追求用心」与「总觉得差一点」之间的消耗落差</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">看动画 →</span>
          </AppLink>
          <AppLink to="/companion/courses?explainer=T-03" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">95 秒书写示范</span>
              <strong>自我关怀双步书写示范</strong>
              <span>跟着示范走一遍从安慰好朋友到稳稳留给自己</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">看示范 →</span>
          </AppLink>
          <AppLink to="/assessment/play/parental_burnout_pba" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">支持性自评</span>
              <strong>父母养育倦怠自评（PBA）</strong>
              <span>23 题，约 5 分钟，观察长期带娃后的消耗与疏离感</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">去自评 →</span>
          </AppLink>
          <AppLink to="/assessment/play/self_compassion_scs_cn" className="cp-topic-assess-row">
            <div>
              <span className="cp-topic-assess-tag">支持性自评</span>
              <strong>自我关怀自评（SCS）</strong>
              <span>26 题，约 5 分钟，留意出错或发火后你习惯怎样对自己说话</span>
            </div>
            <span className="cp-topic-assess-go" aria-hidden="true">去自评 →</span>
          </AppLink>
        </div>
      </section>

      <p className="cp-boundary-note">
        日常自我观察与情绪松动练习参考；如遇持续痛苦或安全风险，请随时打开「
        <AppLink to="/emergency" className="cp-foot-risk-link">紧急求助</AppLink>」。
      </p>
    </CompanionShell>
  );
}
