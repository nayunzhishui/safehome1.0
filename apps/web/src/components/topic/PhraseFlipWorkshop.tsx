// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
import React, { useMemo, useState } from "react";
import { AppLink } from "../../router";
import type { PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { normalizePhraseSceneLabel, normalizePhraseText } from "./perfectionismCloudSync";
import { useGentleSpeech } from "./voiceSpeech";

function stripOuterQuotes(raw?: string | null): string {
  return normalizePhraseText(raw);
}

function formatQuotedPhrase(raw?: string | null): string {
  const clean = stripOuterQuotes(raw);
  return clean ? `“${clean}”` : "";
}

const LEGACY_SCENE_MAP: Record<string, string> = {
  妈妈耗竭: "养育耗竭",
  手机冲突: "手机使用",
  出门催促: "出门准备",
  睡前拉扯: "睡前冲突",
  顶嘴关门: "亲子沟通",
  日常摩擦: "亲子沟通",
};

export function normalizeUnifiedPhraseScene(raw?: string | null): string {
  const base = normalizePhraseSceneLabel(raw);
  return LEGACY_SCENE_MAP[base] || base;
}

export const UNIFIED_PHRASE_SCENES = [
  "作业拖延",
  "考试出分",
  "养育耗竭",
  "睡前冲突",
  "出门准备",
  "手机使用",
  "亲子沟通",
  "周日返校",
  "伴侣温差",
  "专业求助",
] as const;

const FALLBACK_SWAPS: PhraseSwapItem[] = [
  {
    id: "fallback-1",
    scene: "作业拖延",
    raw_phrase: "磨磨蹭蹭干什么呢？天天都要我催！",
    child_reaction: "我又做不好了，干脆更不想动笔。",
    better_phrase: "我看你现在有点累，我们先一起把前两题写完，再休息五分钟好吗？",
  },
  {
    id: "fallback-2",
    scene: "手机使用",
    raw_phrase: "整天就知道玩手机，把眼睛玩瞎算了！",
    child_reaction: "大人根本不懂我的放松方式，我要藏起来玩。",
    better_phrase: "我知道这局正到紧要处，我们约定再过五分钟收起来，到点我提醒你。",
  },
  {
    id: "fallback-3",
    scene: "出门准备",
    raw_phrase: "都几点了还在磨蹭，迟到了别哭！",
    child_reaction: "一慌脑子更乱，鞋带都系不好了。",
    better_phrase: "离出门还有五分钟，先穿鞋还是先背书包，你选一个先来。",
  },
  {
    id: "fallback-4",
    scene: "亲子沟通",
    raw_phrase: "你这是跟谁说话呢？翅膀硬了是不是！",
    child_reaction: "说了也没人听我，不如直接把门关上。",
    better_phrase: "听出来你现在也很委屈，我先不催，等你气顺一点我们再聊。",
  },
  {
    id: "fallback-5",
    scene: "睡前冲突",
    raw_phrase: "天天晚上拖到这时候，明早起不来别喊我！",
    child_reaction: "一上床就要被说教，更不想关灯。",
    better_phrase: "时间确实不早了，剩下的明天再弄，今晚先躺下聊两句再关灯。",
  },
  {
    id: "fallback-6",
    scene: "养育耗竭",
    raw_phrase: "什么都要我操心，我今天实在撑不住了！",
    child_reaction: "是不是因为我太麻烦，大人才这么累？",
    better_phrase: "我今天确实累过头了，先去屋里歇十分钟，待会儿精力缓过来再陪你。",
  },
];

const CUSTOM_REPLY_PRESETS: Record<string, readonly { title: string; text: string }[]> = {
  作业拖延: [
    {
      title: "拆成最小第一步",
      text: "我看你这会儿有点卡壳，咱们先不看整张卷子，只一起开个头写前两题。",
    },
    {
      title: "把顺序交给孩子",
      text: "今晚先写语文还是数学你来定，我先去客厅，半小时后过来看看要不要搭把手。",
    },
    {
      title: "先接住累再谈进度",
      text: "坐了一天确实累了，先喝口水歇五分钟，闹钟一响我们再接着写。",
    },
  ],
  睡前冲突: [
    {
      title: "给明天留余地",
      text: "今天已经够累了，没弄完的留到明天，今晚先上床把身体歇过来。",
    },
    {
      title: "用温和仪式收尾",
      text: "离关灯还有十分钟，选一件你想收尾的小事做完，然后我陪你聊两句就睡。",
    },
    {
      title: "不把焦虑带进被窝",
      text: "刚才催太急了，睡前不翻旧账，明天早上我们再清爽开始。",
    },
  ],
  手机使用: [
    {
      title: "留出收尾缓冲",
      text: "我知道这局还没打完，再给五分钟收个尾，到点把手机放回客厅充电。",
    },
    {
      title: "承认放松再守约定",
      text: "玩一会儿放松很正常，刚才我们约好半小时，现在时间到了，按约定收起来吧。",
    },
    {
      title: "用下一步接住切换",
      text: "放下手机这一下确实舍不得，收好之后咱们一起切点水果聊两句。",
    },
  ],
  出门准备: [
    {
      title: "用具体时间替代催促",
      text: "离出门还有五分钟，先把外套穿上，书包我放在玄关等你。",
    },
    {
      title: "给二选一稳住节奏",
      text: "时间有点紧，你想先穿鞋还是先装水杯？选好一个马上动。",
    },
    {
      title: "降低音量稳住气氛",
      text: "我也怕迟到，所以刚才声音大了点。别慌，我们一步一步来还来得及。",
    },
  ],
  亲子沟通: [
    {
      title: "先退半步不硬碰硬",
      text: "听出来你现在心里也很憋屈，我们俩这会儿都在气头上，先各自缓十分钟再说。",
    },
    {
      title: "留住能对话的门缝",
      text: "我先把刚才急躁的语气收回来。你什么时候想说了，我在客厅等你。",
    },
    {
      title: "肯定情绪不丢底线",
      text: "你可以生气，也完全可以表达不同意；等你气顺一点，我们好好把这件事说清楚。",
    },
  ],
  养育耗竭: [
    {
      title: "如实说出自己电量见底",
      text: "我今天确实累得快绷不住了，不是嫌你烦；先让我安静缓十分钟，再接着聊。",
    },
    {
      title: "允许今晚先做到七分",
      text: "今晚晚饭和家务先简单收一下，把力气留给彼此的睡眠和喘息。",
    },
    {
      title: "把疲惫和孩子分开",
      text: "刚才语气重是因为我今天太紧绷了，先停一下喝口温水，我们慢慢来。",
    },
  ],
  考试出分: [
    {
      title: "先顾人再看分",
      text: "这阵子你也熬了不少夜，看到这个分心里肯定不好受；今晚先吃饭歇着，错题明晚再一起看。",
    },
    {
      title: "把一次成绩放回过程里",
      text: "这张卷子只是帮我们看出哪块卡壳，不代表你这段时间白努力了。",
    },
    {
      title: "定下短时间复盘",
      text: "明天挑你最有把握的三道错题，咱们只看十五分钟，看懂一道就算收获。",
    },
  ],
  周日返校: [
    {
      title: "接住返校前的发沉",
      text: "周末快结束了心里有点发沉很正常，咱们先把明天要带的东西放好，剩下的慢慢来。",
    },
    {
      title: "留一段轻松收尾",
      text: "书包理好之后，今晚留二十分钟做一件让你放松的小事再睡。",
    },
    {
      title: "少讲大道理多陪在身边",
      text: "明天去学校如果觉得哪节课紧绷，放学回来随时跟我吐槽。",
    },
  ],
  伴侣温差: [
    {
      title: "讲具体分工不翻旧账",
      text: "今晚盯作业我有点撑不住了，能不能请你接手睡前洗漱这半小时，让我先喘口气？",
    },
    {
      title: "避开孩子当面争执",
      text: "关于规矩咱们俩想法有点不一样，等孩子睡了咱们花十分钟对齐一下。",
    },
    {
      title: "先说需要再给空间",
      text: "我并不是怪你不管，是今天两头压过来太累了，想请你今晚先搭把手。",
    },
  ],
  专业求助: [
    {
      title: "温和提出找外援",
      text: "最近咱们俩都觉得挺吃力的，找个懂青少年的专业老师聊聊，不是谁有毛病，是想一起省点力。",
    },
    {
      title: "不贴标签只讲支持",
      text: "你扛着这些不舒服已经很久了，咱们一起找专业的人帮着出出主意好不好？",
    },
    {
      title: "给孩子保留选择感",
      text: "如果你还没准备好一起去，我可以先替你去问问专业建议，回来再商量。",
    },
  ],
};

export interface PhraseFlipWorkshopProps {
  allSwaps: PhraseSwapItem[];
  customSwaps: PhraseSwapItem[];
  onAddCustomSwap: (item: PhraseSwapItem) => void;
  onDeleteCustomSwap: (id: string) => void;
  tonightPhrases: string[];
  onSaveTonightPhrase: (phrase: string) => void;
  onRemoveTonightPhrase?: (phrase: string) => void;
  guideTrigger?: React.ReactNode;
  guideDrawer?: React.ReactNode;
}

export function PhraseFlipWorkshop({
  allSwaps,
  customSwaps,
  onAddCustomSwap,
  onDeleteCustomSwap,
  tonightPhrases,
  onSaveTonightPhrase,
  guideTrigger,
  guideDrawer,
}: PhraseFlipWorkshopProps) {
  const curatedSwaps = useMemo<PhraseSwapItem[]>(() => {
    const source = allSwaps.length > 0 ? allSwaps : FALLBACK_SWAPS;
    return source.map((item) => ({
      ...item,
      scene: normalizeUnifiedPhraseScene(item.scene),
    }));
  }, [allSwaps]);

  const normalizedCustomSwaps = useMemo<PhraseSwapItem[]>(
    () =>
      customSwaps.map((item) => ({
        ...item,
        scene: normalizeUnifiedPhraseScene(item.scene),
      })),
    [customSwaps],
  );

  const [swapScene, setSwapScene] = useState<string>("全部");
  const [swapIndex, setSwapIndex] = useState<number>(0);
  const [swapFlipped, setSwapFlipped] = useState<boolean>(false);

  // Custom flip-card composer state (folded by default to avoid double 10-chip stack)
  const [composerOpen, setComposerOpen] = useState<boolean>(false);
  const [draftScene, setDraftScene] = useState<string>(UNIFIED_PHRASE_SCENES[0]);
  const [draftRaw, setDraftRaw] = useState<string>("");
  const [draftBetter, setDraftBetter] = useState<string>(CUSTOM_REPLY_PRESETS["作业拖延"][0].text);
  const [composerHint, setComposerHint] = useState<string>("");

  const speech = useGentleSpeech();

  const combinedSwaps = useMemo(
    () => [...normalizedCustomSwaps, ...curatedSwaps],
    [normalizedCustomSwaps, curatedSwaps],
  );

  const unifiedScenes = useMemo(() => {
    const discovered: string[] = [];
    for (const s of UNIFIED_PHRASE_SCENES) {
      if (combinedSwaps.some((item) => item.scene === s)) discovered.push(s);
    }
    for (const item of combinedSwaps) {
      if (item.scene && !discovered.includes(item.scene)) discovered.push(item.scene);
    }
    return discovered.length > 0 ? discovered : [...UNIFIED_PHRASE_SCENES];
  }, [combinedSwaps]);

  const swapScenes = useMemo(() => {
    const list = ["全部"];
    if (normalizedCustomSwaps.length > 0) list.push("我写的");
    for (const s of unifiedScenes) {
      if (!list.includes(s)) list.push(s);
    }
    return list;
  }, [unifiedScenes, normalizedCustomSwaps.length]);

  const filteredSwaps = useMemo(() => {
    if (swapScene === "全部") return combinedSwaps;
    if (swapScene === "我写的") return normalizedCustomSwaps;
    return combinedSwaps.filter((s) => s.scene === swapScene);
  }, [combinedSwaps, normalizedCustomSwaps, swapScene]);

  const safeIndex = filteredSwaps.length ? swapIndex % filteredSwaps.length : 0;
  const currentSwap = filteredSwaps[safeIndex] || null;
  const isCurrentCustom = Boolean(currentSwap?.id?.startsWith("custom-"));
  const currentRawClean = stripOuterQuotes(currentSwap?.raw_phrase);
  const currentBetterClean = stripOuterQuotes(currentSwap?.better_phrase);
  const isSavedTonight = Boolean(
    currentBetterClean && tonightPhrases.some((p) => stripOuterQuotes(p) === currentBetterClean),
  );

  const replyCandidates = useMemo(() => {
    const base = [...(CUSTOM_REPLY_PRESETS[draftScene] || CUSTOM_REPLY_PRESETS["亲子沟通"])];
    const matched = curatedSwaps.find((item) => item.scene === draftScene && item.better_phrase);
    if (matched) {
      const cleanText = stripOuterQuotes(matched.better_phrase);
      if (cleanText && !base.some((b) => b.text === cleanText)) {
        base.push({ title: "精选库参考", text: cleanText });
      }
    }
    return base.slice(0, 4);
  }, [draftScene, curatedSwaps]);

  function handleSelectDraftScene(scene: string) {
    setDraftScene(scene);
    const first = (CUSTOM_REPLY_PRESETS[scene] || CUSTOM_REPLY_PRESETS["亲子沟通"])[0];
    if (first) setDraftBetter(first.text);
    setComposerHint("");
  }

  function handleCreateCustomCard() {
    const cleanRaw = stripOuterQuotes(draftRaw);
    const cleanBetter = stripOuterQuotes(draftBetter);
    if (!cleanRaw) {
      setComposerHint("先写一句你常脱口而出的气话。");
      return;
    }
    if (!cleanBetter) {
      setComposerHint("请点选或填写一句翻卡后的稳住回应。");
      return;
    }
    const newItem: PhraseSwapItem = {
      id: `custom-${Date.now()}`,
      scene: normalizeUnifiedPhraseScene(draftScene),
      raw_phrase: cleanRaw,
      child_reaction: "你为自己定制的气话换法翻卡，可随时翻面回看或收藏。",
      better_phrase: cleanBetter,
    };
    onAddCustomSwap(newItem);
    speech.stop();
    setSwapScene("我写的");
    setSwapIndex(0);
    setSwapFlipped(true);
    setDraftRaw("");
    setComposerHint("已生成专属翻卡并同步保存，已切到上方翻开背面。");
  }

  function handleDeleteCustomCard(id: string) {
    onDeleteCustomSwap(id);
    speech.stop();
    setSwapFlipped(false);
    if (normalizedCustomSwaps.length <= 1 && swapScene === "我写的") {
      setSwapScene("全部");
    }
    setSwapIndex(0);
  }

  function goPrev() {
    speech.stop();
    setSwapIndex((prev) =>
      filteredSwaps.length ? (prev - 1 + filteredSwaps.length) % filteredSwaps.length : 0,
    );
    setSwapFlipped(false);
  }

  function goNext() {
    speech.stop();
    setSwapIndex((prev) => (filteredSwaps.length ? (prev + 1) % filteredSwaps.length : 0));
    setSwapFlipped(false);
  }

  function handleSpeakFace(face: "front" | "back", event: React.MouseEvent) {
    event.stopPropagation();
    if (!currentSwap) return;
    const clipId = `phrase-${currentSwap.id}-${face}`;
    if (speech.isPlaying && speech.activeClipId === clipId) {
      speech.togglePause();
      return;
    }
    const text =
      face === "front"
        ? `急躁时容易脱口而出：${currentRawClean}`
        : `先停三秒、放平音量，试着换成：${currentBetterClean}`;
    speech.speak(text, {
      clipId,
      volume: face === "front" ? 0.78 : 0.88,
      rate: face === "front" ? 0.94 : 0.86,
      pitch: 1.0,
    });
  }

  return (
    <section className="cp-card cp-stack cp-ws-flat-card" aria-label="气话换法翻卡">
      <div className="cp-ws-panel-head">
        <div className="cp-ws-panel-title-wrap">
          <h3 className="cp-card-title">
            {combinedSwaps.length > 0 ? `气话换法翻卡（共 ${combinedSwaps.length} 组）` : "气话换法翻卡"}
          </h3>
        </div>
        <div className="cp-ws-panel-head-actions">
          {filteredSwaps.length > 0 && (
            <span className="cp-help cp-phrase-counter cp-tabular">
              {safeIndex + 1} / {filteredSwaps.length}
            </span>
          )}
          {guideTrigger}
        </div>
      </div>

      {guideDrawer}

      {/* Unified Scene Filter Bar */}
      <div className="cp-pills cp-phrase-scene-pills" role="group" aria-label="按场景筛选气话换法">
        {swapScenes.map((scene) => (
          <button
            key={scene}
            type="button"
            className={`cp-pill${swapScene === scene ? " is-active" : ""}`}
            aria-pressed={swapScene === scene}
            onClick={() => {
              speech.stop();
              setSwapScene(scene);
              setSwapIndex(0);
              setSwapFlipped(false);
            }}
          >
            {scene === "我写的" ? `我写的（${normalizedCustomSwaps.length}）` : scene}
          </button>
        ))}
      </div>

      {/* Flip Card */}
      {currentSwap ? (
        <div className="cp-stack-sm">
          <div className="cp-flip-scene">
            <div
              className={`cp-flip-inner cp-flip-inner--interactive${swapFlipped ? " is-flipped" : ""}`}
              onClick={(e) => {
                if ((e.target as HTMLElement | null)?.closest?.("button, a, input")) return;
                speech.stop();
                setSwapFlipped((prev) => !prev);
              }}
            >
              {/* FRONT FACE: Raw impatient phrase (Warm clay hand-journal face) */}
              <div className="cp-flip-face cp-flip-face--front cp-flip-face--phrase-front" aria-hidden={swapFlipped}>
                <div className="cp-row-between">
                  <span className="cp-row cp-row-tight">
                    <span className="cp-phrase-face-pill is-clay">少说</span>
                    <span className="cp-help cp-flip-face-label">
                      急躁脱口版（{currentSwap.scene}）
                    </span>
                  </span>
                  <span className="cp-help cp-flip-face-hint">
                    点击卡片翻看换法 ↻
                  </span>
                </div>

                <p className="cp-quote-serif cp-flip-quote">
                  {formatQuotedPhrase(currentSwap.raw_phrase)}
                </p>

                {currentSwap.child_reaction && (
                  <p className="cp-help">
                    孩子听到的往往是：{currentSwap.child_reaction}
                  </p>
                )}

                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={swapFlipped}
                    onClick={(e) => handleSpeakFace("front", e)}
                  >
                    {speech.isPlaying && speech.activeClipId === `phrase-${currentSwap.id}-front`
                      ? speech.isPaused
                        ? "继续朗读正面"
                        : "暂停朗读"
                      : "听一听正面语气"}
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    disabled={swapFlipped}
                    onClick={(e) => {
                      e.stopPropagation();
                      speech.stop();
                      setSwapFlipped(true);
                    }}
                  >
                    翻到稳住重说版
                  </button>
                </div>
              </div>

              {/* BACK FACE: Calm rephrased version (Celadon hand-journal face) */}
              <div className="cp-flip-face cp-flip-face--back cp-flip-face--phrase-back" aria-hidden={!swapFlipped}>
                <div className="cp-row-between">
                  <span className="cp-row cp-row-tight">
                    <span className="cp-phrase-face-pill is-celadon">换说</span>
                    <span className="cp-help cp-flip-face-label cp-flip-face-label--back">
                      稳住重说版（{currentSwap.scene}）
                    </span>
                  </span>
                  <span className="cp-help cp-flip-face-hint">
                    点击卡片翻回正面 ↻
                  </span>
                </div>

                <p className="cp-quote-serif cp-flip-quote">
                  {formatQuotedPhrase(currentSwap.better_phrase)}
                </p>

                <p className="cp-help cp-flip-back-note">
                  先停三秒、把音量放平，只说出这一句就够了。
                </p>

                <div className="cp-row-between">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={!swapFlipped}
                    onClick={(e) => handleSpeakFace("back", e)}
                  >
                    {speech.isPlaying && speech.activeClipId === `phrase-${currentSwap.id}-back`
                      ? speech.isPaused
                        ? "继续朗读稳住版"
                        : "暂停朗读"
                      : "轻声朗读这一句"}
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    disabled={!swapFlipped}
                    onClick={(e) => {
                      e.stopPropagation();
                      speech.stop();
                      setSwapFlipped(false);
                    }}
                  >
                    翻回正面
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Caption fallback progress bar when playing */}
          {speech.isPlaying && (
            <div className="cp-speech-caption cp-stack-sm" aria-live="polite">
              <div className="cp-row-between">
                <span className="cp-help cp-speech-status">
                  {speech.mode === "speech" ? "正在温和朗读" : "静音字幕陪伴"}
                </span>
                <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={speech.stop}>
                  停止
                </button>
              </div>
              <div className="cp-caption-bar" aria-hidden="true">
                <div
                  className="cp-caption-bar-fill"
                  style={{ width: `${Math.round(speech.captionProgress * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* Prev / Next / Save Bar */}
          <div className="cp-row-between">
            <div className="cp-row cp-row-tight">
              <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={goPrev}>
                上一组
              </button>
              <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={goNext}>
                下一组
              </button>
              {isCurrentCustom && currentSwap && (
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => handleDeleteCustomCard(currentSwap.id)}
                >
                  删除这张自建卡
                </button>
              )}
            </div>
            <button
              type="button"
              className={`cp-btn cp-btn-sm ${isSavedTonight ? "cp-btn-tonal" : "cp-btn-secondary"}`}
              aria-pressed={isSavedTonight}
              onClick={() => {
                if (currentBetterClean) onSaveTonightPhrase(currentBetterClean);
              }}
            >
              {isSavedTonight ? "已收藏今晚试一句" : "收藏今晚试一句"}
            </button>
          </div>
        </div>
      ) : (
        <p className="cp-help">正在读取气话换法库…</p>
      )}

      {/* Collapsible Custom Phrase Flip Card Composer */}
      <div className="cp-section-divider cp-phrase-composer" aria-label="自定义气话翻卡">
        <div className="cp-row-between">
          <button
            type="button"
            className="cp-phrase-composer-toggle"
            aria-expanded={composerOpen}
            onClick={() => setComposerOpen((prev) => !prev)}
          >
            <span>
              {composerOpen ? "收起专属气话翻卡编辑" : "+ 定制你家专属气话翻卡"}
            </span>
            <span className="cp-help">{composerOpen ? "▴" : "▾"}</span>
          </button>
          {normalizedCustomSwaps.length > 0 ? (
            <span className="cp-help cp-tabular">已建 {normalizedCustomSwaps.length} 张</span>
          ) : null}
        </div>

        {composerOpen ? (
          <div className="cp-stack-sm cp-phrase-composer-body">
            <div className="cp-pills cp-phrase-scene-pills" role="group" aria-label="选择自定义翻卡场景">
              {unifiedScenes.map((scene) => (
                <button
                  key={scene}
                  type="button"
                  className={`cp-pill${draftScene === scene ? " is-active" : ""}`}
                  aria-pressed={draftScene === scene}
                  onClick={() => handleSelectDraftScene(scene)}
                >
                  {scene}
                </button>
              ))}
            </div>

            <div className="cp-field">
              <label className="cp-label" htmlFor="custom-phrase-raw">
                我容易脱口而出的气话（正面）
              </label>
              <input
                id="custom-phrase-raw"
                type="text"
                className="cp-input"
                value={draftRaw}
                onChange={(e) => {
                  setDraftRaw(e.target.value);
                  if (composerHint) setComposerHint("");
                }}
                placeholder="例如：说了一百遍还是不听，非要等我发火才肯动吗？"
              />
            </div>

            <div className="cp-stack-sm">
              <span className="cp-label">选一句翻卡后的稳住回应（点击带入下方，也可自己改写）</span>
              <div className="cp-phrase-reply-options">
                {replyCandidates.map((cand) => {
                  const selected = stripOuterQuotes(draftBetter) === cand.text;
                  return (
                    <button
                      key={`${draftScene}-${cand.title}`}
                      type="button"
                      className={`cp-phrase-reply-option${selected ? " is-selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => {
                        setDraftBetter(cand.text);
                        setComposerHint("");
                      }}
                    >
                      <div className="cp-row-between">
                        <strong>{cand.title}</strong>
                        {selected ? <span className="cp-ws-picked-tag">已选用</span> : null}
                      </div>
                      <span>{cand.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="cp-field">
              <label className="cp-label" htmlFor="custom-phrase-better">
                翻开背面时我想对自己和孩子说（可微调）
              </label>
              <textarea
                id="custom-phrase-better"
                className="cp-textarea cp-phrase-composer-textarea"
                value={draftBetter}
                onChange={(e) => setDraftBetter(e.target.value)}
                placeholder="写下你更顺口、稳住底线又不伤关系的一句回应"
              />
            </div>

            <div className="cp-row-between">
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleCreateCustomCard}
              >
                生成专属翻卡并翻面看看
              </button>
              {composerHint ? (
                <span className="cp-help" role="status">
                  {composerHint}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Matching Perfectionism Evidence Card Bridge */}
      <div className="cp-ws-card-bridge">
        <span className="cp-help">配套循证练习卡</span>
        <AppLink
          className="cp-btn cp-btn-outline cp-btn-sm cp-ws-bridge-link"
          to="/companion/training?card_id=pp_rule_to_guide"
        >
          把「必须做到满分」改成灵活指南 →
        </AppLink>
      </div>
    </section>
  );
}
