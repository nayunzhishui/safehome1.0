// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useMemo, useState } from "react";
import type { PhraseSwapItem } from "../../services/domains/contentLibraryApi";
import { useGentleSpeech } from "./voiceSpeech";

const OUTER_QUOTES_RE = /^[“"「『]+|[”"」』]+$/g;

function stripOuterQuotes(raw?: string | null): string {
  return String(raw || "").trim().replace(OUTER_QUOTES_RE, "").trim();
}

function formatQuotedPhrase(raw?: string | null): string {
  const clean = stripOuterQuotes(raw);
  return clean ? `“${clean}”` : "";
}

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
    scene: "手机冲突",
    raw_phrase: "整天就知道玩手机，把眼睛玩瞎算了！",
    child_reaction: "大人根本不懂我的放松方式，我要藏起来玩。",
    better_phrase: "我知道这局正到紧要处，我们约定再过五分钟收起来，到点我提醒你。",
  },
  {
    id: "fallback-3",
    scene: "出门催促",
    raw_phrase: "都几点了还在磨蹭，迟到了别哭！",
    child_reaction: "一慌脑子更乱，鞋带都系不好了。",
    better_phrase: "离出门还有五分钟，先穿鞋还是先背书包，你选一个先来。",
  },
  {
    id: "fallback-4",
    scene: "顶嘴关门",
    raw_phrase: "你这是跟谁说话呢？翅膀硬了是不是！",
    child_reaction: "说了也没人听我，不如直接把门关上。",
    better_phrase: "听出来你现在也很委屈，我先不催，等你气顺一点我们再聊。",
  },
  {
    id: "fallback-5",
    scene: "睡前拉扯",
    raw_phrase: "天天晚上拖到这时候，明早起不来别喊我！",
    child_reaction: "一上床就要被说教，更不想关灯。",
    better_phrase: "时间确实不早了，剩下的明天再弄，今晚先躺下聊两句再关灯。",
  },
  {
    id: "fallback-6",
    scene: "日常摩擦",
    raw_phrase: "说过多少遍了还是记不住，怎么这么不省心！",
    child_reaction: "原来我怎么都做不对，干脆躲远点。",
    better_phrase: "这件事刚才让我有点急了，我们先停一停，一起看看怎么收尾。",
  },
];

const CUSTOM_SCENES = [
  "作业拖延",
  "手机冲突",
  "出门催促",
  "顶嘴关门",
  "睡前拉扯",
  "日常摩擦",
] as const;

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
  手机冲突: [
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
  出门催促: [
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
  顶嘴关门: [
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
  睡前拉扯: [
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
  日常摩擦: [
    {
      title: "先停三秒承认急了",
      text: "刚才是我太着急，话冲了点。先停一下，我们平心静气看看怎么解决。",
    },
    {
      title: "把人跟事分开",
      text: "这件事确实需要改，但不代表你不好，我们一起想个下回更顺手的办法。",
    },
    {
      title: "说出自己的真实担心",
      text: "我声音变大不是要否定你，是我心里有点担心，咱们慢慢商量好不好。",
    },
  ],
};

const CUSTOM_SWAPS_STORAGE_KEY = "safehome:customPhraseSwaps";

function loadCustomSwaps(): PhraseSwapItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_SWAPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.raw_phrase === "string" && typeof item.better_phrase === "string")
      .slice(0, 30);
  } catch {
    return [];
  }
}

function persistCustomSwaps(items: PhraseSwapItem[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_SWAPS_STORAGE_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Ignore localStorage quota errors
  }
}

export interface PhraseFlipWorkshopProps {
  allSwaps: PhraseSwapItem[];
  tonightPhrases: string[];
  onSaveTonightPhrase: (phrase: string) => void;
  onRemoveTonightPhrase?: (phrase: string) => void;
}

export function PhraseFlipWorkshop({
  allSwaps,
  tonightPhrases,
  onSaveTonightPhrase,
  onRemoveTonightPhrase,
}: PhraseFlipWorkshopProps) {
  const curatedSwaps = allSwaps.length > 0 ? allSwaps : FALLBACK_SWAPS;
  const [customSwaps, setCustomSwaps] = useState<PhraseSwapItem[]>(() => loadCustomSwaps());
  const [swapScene, setSwapScene] = useState<string>("全部");
  const [swapIndex, setSwapIndex] = useState<number>(0);
  const [swapFlipped, setSwapFlipped] = useState<boolean>(false);

  // Custom flip-card composer state
  const [draftScene, setDraftScene] = useState<string>("作业拖延");
  const [draftRaw, setDraftRaw] = useState<string>("");
  const [draftBetter, setDraftBetter] = useState<string>(CUSTOM_REPLY_PRESETS["作业拖延"][0].text);
  const [composerHint, setComposerHint] = useState<string>("");

  const speech = useGentleSpeech();

  const combinedSwaps = useMemo(
    () => [...customSwaps, ...curatedSwaps],
    [customSwaps, curatedSwaps],
  );

  const swapScenes = useMemo(() => {
    const list = ["全部"];
    if (customSwaps.length > 0) list.push("我写的");
    curatedSwaps.forEach((s) => {
      if (s.scene && !list.includes(s.scene)) list.push(s.scene);
    });
    return list;
  }, [curatedSwaps, customSwaps.length]);

  const filteredSwaps = useMemo(() => {
    if (swapScene === "全部") return combinedSwaps;
    if (swapScene === "我写的") return customSwaps;
    return combinedSwaps.filter((s) => s.scene === swapScene);
  }, [combinedSwaps, customSwaps, swapScene]);

  const safeIndex = filteredSwaps.length ? swapIndex % filteredSwaps.length : 0;
  const currentSwap = filteredSwaps[safeIndex] || null;
  const isCurrentCustom = Boolean(currentSwap?.id?.startsWith("custom-"));
  const currentRawClean = stripOuterQuotes(currentSwap?.raw_phrase);
  const currentBetterClean = stripOuterQuotes(currentSwap?.better_phrase);
  const isSavedTonight = Boolean(
    currentBetterClean && tonightPhrases.some((p) => stripOuterQuotes(p) === currentBetterClean),
  );

  const replyCandidates = useMemo(() => {
    const base = [...(CUSTOM_REPLY_PRESETS[draftScene] || CUSTOM_REPLY_PRESETS["日常摩擦"])];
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
    const first = (CUSTOM_REPLY_PRESETS[scene] || CUSTOM_REPLY_PRESETS["日常摩擦"])[0];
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
      scene: draftScene,
      raw_phrase: cleanRaw,
      child_reaction: "你为自己定制的气话换法翻卡，可随时翻面回看或收藏。",
      better_phrase: cleanBetter,
    };
    const nextCustom = [newItem, ...customSwaps].slice(0, 30);
    setCustomSwaps(nextCustom);
    persistCustomSwaps(nextCustom);
    speech.stop();
    setSwapScene("我写的");
    setSwapIndex(0);
    setSwapFlipped(true);
    setDraftRaw("");
    setComposerHint("已生成专属翻卡并切到上方翻开背面。");
  }

  function handleDeleteCustomCard(id: string) {
    const nextCustom = customSwaps.filter((item) => item.id !== id);
    setCustomSwaps(nextCustom);
    persistCustomSwaps(nextCustom);
    speech.stop();
    setSwapFlipped(false);
    if (nextCustom.length === 0 && swapScene === "我写的") {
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
    <section className="cp-card cp-stack" aria-label="气话换法翻卡">
      <div className="cp-row-between">
        <div>
          <h3 className="cp-card-title">
            {combinedSwaps.length > 0 ? `气话换法翻卡（共 ${combinedSwaps.length} 组）` : "气话换法翻卡"}
          </h3>
        </div>
        {filteredSwaps.length > 0 && (
          <span className="cp-help cp-phrase-counter">
            {safeIndex + 1} / {filteredSwaps.length}
          </span>
        )}
      </div>

      {/* Scene Filter Bar */}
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
            {scene === "我写的" ? `我写的（${customSwaps.length}）` : scene}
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
              {/* FRONT FACE: Raw impatient phrase */}
              <div className="cp-flip-face cp-flip-face--front" aria-hidden={swapFlipped}>
                <div className="cp-row-between">
                  <span className="cp-help cp-flip-face-label">
                    急躁脱口版（{currentSwap.scene}）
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

              {/* BACK FACE: Calm rephrased version */}
              <div className="cp-flip-face cp-flip-face--back" aria-hidden={!swapFlipped}>
                <div className="cp-row-between">
                  <span className="cp-help cp-flip-face-label cp-flip-face-label--back">
                    稳住重说版（{currentSwap.scene}）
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
            <div className="cp-card-soft cp-stack-sm cp-speech-caption" aria-live="polite">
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
              className="cp-btn cp-btn-secondary cp-btn-sm"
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

      {/* Custom Phrase Flip Card Composer */}
      <div className="cp-section-divider cp-phrase-composer" aria-label="自定义气话翻卡">
        <div className="cp-row-between">
          <h4 className="cp-phrase-composer-title">写一张我自己的气话翻卡</h4>
          <span className="cp-help">以上为精选示例，也可以填入你家的常见原话</span>
        </div>

        <div className="cp-pills cp-phrase-scene-pills" role="group" aria-label="选择自定义翻卡场景">
          {CUSTOM_SCENES.map((scene) => (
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
                  <strong>{cand.title}</strong>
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

      {/* Saved Tonight Phrases */}
      {tonightPhrases.length > 0 && (
        <div className="cp-section-divider cp-stack-sm">
          <span className="cp-label">已收藏，今晚想试的一句</span>
          <div className="cp-hairline-list">
            {tonightPhrases.slice(0, 4).map((phrase) => (
              <div key={phrase} className="cp-hairline-row cp-hairline-row--static">
                <span className="cp-phrase-saved-text">
                  {formatQuotedPhrase(phrase)}
                </span>
                {onRemoveTonightPhrase && (
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={() => onRemoveTonightPhrase(phrase)}
                  >
                    移出
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
