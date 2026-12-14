// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
// 工坊 5（气话换法翻卡）深化与沉淀触感互动模块：
// 深化：日记原话吸入与 3D 双面宣纸制卡台 + 3 秒接话指南；沉淀：双面轻滑回访台 + 完整保留管用库与复制收藏。

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink } from "../../../router";
import type { PhraseSceneMeta, PhraseSwapItem } from "../../../services/domains/contentLibraryApi";
import { listDiaries, type DiaryRecord } from "../../../services/domains/parentCompanionApi";
import {
  InkParticleCanvas,
  InkStampSeal,
  InkSwipeCardDeck,
  useQuietSafetyMotion,
  type InkParticleCanvasHandle,
  type InkSwipeCardItem,
  type InkSwipeDirection,
} from "../InkWashFx";
import { normalizeUnifiedPhraseScene, UNIFIED_PHRASE_SCENES } from "../PhraseFlipWorkshop";
import type { EffectivePhraseRecord } from "../perfectionismCloudSync";
import {
  buildPhraseFollowupItems,
  collectSceneReplyGuides,
  extractDiarySnippetsForPhrases,
  type PhraseFollowupItem,
  type WorkshopTierKey,
} from "../workshopSeriesData";

export interface PhrasesTierPreviewPayload {
  headline: string;
  detail?: string;
  stampLabel?: string;
  stamped?: boolean;
}

export interface PhrasesTierToysProps {
  tier: Exclude<WorkshopTierKey, "l1">;
  ownerUserId: string;
  quietSafetyMode: boolean;
  currentTension: number;
  phraseScenes: PhraseSceneMeta[];
  customSwaps: PhraseSwapItem[];
  onAddCustomSwap: (item: PhraseSwapItem) => void;
  tonightPhrases: string[];
  onSaveTonightPhrase: (phrase: string) => void;
  effectivePhrases: EffectivePhraseRecord[];
  onMarkPhraseEffective: (
    text: string,
    options?: { scene?: string; raw_phrase?: string; source?: string; toggle?: boolean },
  ) => void;
  onCopyText: (key: string, text: string) => void;
  copiedKey: string;
  onSwitchTier: (tier: WorkshopTierKey) => void;
  onCompleteStep: (tier: Exclude<WorkshopTierKey, "l1">, stampCode?: string) => void;
  onPreviewChange?: (preview: PhrasesTierPreviewPayload) => void;
}

const SCENE_GENTLE_SUGGESTIONS: Record<string, readonly string[]> = {
  作业拖延: [
    "我看你这会儿有点累，咱们先歇五分钟喝口水，再从最简单那一步开始。",
    "今晚先写语文还是数学你来定，二十分钟后我再过来看看要不要搭把手。",
  ],
  睡前冲突: [
    "今天已经够累了，没弄完的留到明早，今晚先把心情和睡眠护住。",
    "离关灯还有十分钟，选一件你想收尾的小事做完，然后咱们聊两句就睡。",
  ],
  手机使用: [
    "我知道这局还没收尾，再给五分钟，到点咱们一起把手机放回客厅充电。",
    "放松一会儿很正常，按约定收好之后咱们一起切点水果聊两句。",
  ],
  出门准备: [
    "离出门还有五分钟，先穿鞋还是先装水杯，你选一个先来。",
    "我也怕迟到刚才语气急了，别慌，咱们一步一步来还来得及。",
  ],
  亲子沟通: [
    "听出来你现在也很委屈，咱们都在气头上，先各自缓十分钟再说。",
    "我先把刚才急躁的语气收回来，你愿意聊的时候我在客厅等你。",
  ],
  养育耗竭: [
    "我今天确实累得快绷不住了，不是嫌你烦；先让我安静歇十分钟再陪你。",
    "今晚晚饭和家务先按七分收尾，把力气留给彼此的喘息和睡眠。",
  ],
  考试出分: [
    "这阵子你也熬了不少夜，看到这个分心里肯定不好受；今晚先吃饭歇着。",
    "这张卷子只是帮我们看出哪块卡壳，不代表你这段时间白努力了。",
  ],
  周日返校: [
    "周末快结束了心里发沉很正常，先把明天要带的东西放好，剩下的慢慢来。",
    "书包理好之后，今晚留二十分钟做一件让你放松的小事再睡。",
  ],
};

interface FollowupDeckCard extends InkSwipeCardItem {
  followup: PhraseFollowupItem;
}

export function PhrasesTierToys({
  tier,
  ownerUserId,
  quietSafetyMode,
  currentTension,
  phraseScenes,
  customSwaps,
  onAddCustomSwap,
  tonightPhrases,
  onSaveTonightPhrase,
  effectivePhrases,
  onMarkPhraseEffective,
  onCopyText,
  copiedKey,
  onSwitchTier,
  onCompleteStep,
  onPreviewChange,
}: PhrasesTierToysProps) {
  const { isQuietLocked } = useQuietSafetyMotion(quietSafetyMode, currentTension);
  const particleRef = useRef<InkParticleCanvasHandle | null>(null);

  const [diaryItems, setDiaryItems] = useState<DiaryRecord[]>([]);
  const [diaryLoaded, setDiaryLoaded] = useState<boolean>(false);
  const [draftScene, setDraftScene] = useState<string>(UNIFIED_PHRASE_SCENES[0]);
  const [draftRaw, setDraftRaw] = useState<string>("");
  const [draftBetter, setDraftBetter] = useState<string>(
    SCENE_GENTLE_SUGGESTIONS["作业拖延"][0],
  );
  const [cardFlipped, setCardFlipped] = useState<boolean>(false);
  const [inhaleSeq, setInhaleSeq] = useState<number>(0);
  const [mintedStamp, setMintedStamp] = useState<boolean>(false);
  const [phraseMsg, setPhraseMsg] = useState<string>("");
  const [guideSceneFilter, setGuideSceneFilter] = useState<string>("全部");

  // L3 review deck local state
  const [tweakQueueIds, setTweakQueueIds] = useState<string[]>([]);
  const [tweakTarget, setTweakTarget] = useState<PhraseFollowupItem | null>(null);
  const [tweakDraftText, setTweakDraftText] = useState<string>("");
  const [followupNotice, setFollowupNotice] = useState<string>("");

  useEffect(() => {
    if (tier !== "l2" || !ownerUserId || diaryLoaded) return;
    let alive = true;
    listDiaries({ limit: 5 })
      .then((res) => {
        if (!alive) return;
        setDiaryItems(Array.isArray(res.items) ? res.items : []);
        setDiaryLoaded(true);
      })
      .catch(() => {
        if (alive) setDiaryLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [tier, ownerUserId, diaryLoaded]);

  const diarySnippets = useMemo(() => extractDiarySnippetsForPhrases(diaryItems, 5), [diaryItems]);

  const replyGuides = useMemo(
    () => collectSceneReplyGuides(phraseScenes, guideSceneFilter),
    [phraseScenes, guideSceneFilter],
  );

  const replyGuideSceneTabs = useMemo(() => {
    const allGuides = collectSceneReplyGuides(phraseScenes, "全部");
    const unique = Array.from(new Set(allGuides.map((g) => g.scene)));
    return ["全部", ...unique];
  }, [phraseScenes]);

  const followupItems = useMemo(
    () => buildPhraseFollowupItems(tonightPhrases, customSwaps, effectivePhrases),
    [tonightPhrases, customSwaps, effectivePhrases],
  );

  const pendingDeckItems = useMemo<FollowupDeckCard[]>(() => {
    return followupItems
      .filter((item) => !item.isEffective && !tweakQueueIds.includes(item.id))
      .map((item) => ({
        id: item.id,
        title: item.betterPhrase,
        followup: item,
      }));
  }, [followupItems, tweakQueueIds]);

  const gentleSuggestions =
    SCENE_GENTLE_SUGGESTIONS[draftScene] || SCENE_GENTLE_SUGGESTIONS["亲子沟通"];

  useEffect(() => {
    if (!onPreviewChange) return;
    if (tier === "l2") {
      onPreviewChange({
        headline: draftBetter.trim() || "双面宣纸制卡台",
        detail: draftRaw.trim()
          ? `原话：“${draftRaw.trim().slice(0, 22)}${draftRaw.trim().length > 22 ? "…" : ""}”`
          : `场景：${draftScene}（点日记原话或写一句即可翻面制卡）`,
        stampLabel: mintedStamp ? "已入今晚试" : "双面制卡",
        stamped: mintedStamp,
      });
    } else {
      onPreviewChange({
        headline: `已标管用 ${effectivePhrases.length} 句`,
        detail:
          pendingDeckItems.length > 0
            ? `还有 ${pendingDeckItems.length} 句待次日轻滑回访`
            : "今晚试过的顺口话都会留在我家话术本里",
        stampLabel: effectivePhrases.length > 0 ? "我家管用" : "沉淀回访",
        stamped: effectivePhrases.length > 0,
      });
    }
  }, [
    tier,
    draftBetter,
    draftRaw,
    draftScene,
    mintedStamp,
    effectivePhrases.length,
    pendingDeckItems.length,
    onPreviewChange,
  ]);

  function handleInhaleDiaryQuote(fullText: string, scene: string) {
    setDraftRaw(fullText);
    const mappedScene = normalizeUnifiedPhraseScene(scene);
    if ((UNIFIED_PHRASE_SCENES as readonly string[]).includes(mappedScene)) {
      setDraftScene(mappedScene);
      const firstSuggestion = (SCENE_GENTLE_SUGGESTIONS[mappedScene] || [])[0];
      if (firstSuggestion) setDraftBetter(firstSuggestion);
    }
    setCardFlipped(false);
    setMintedStamp(false);
    setInhaleSeq((seq) => seq + 1);
    setPhraseMsg("原话已吸入宣纸卡片正面，翻到背面微调稳住重说版即可制卡。");
  }

  function handleMintCard(alsoSaveTonight: boolean) {
    const cleanRaw = draftRaw.trim();
    const cleanBetter = draftBetter.trim();
    if (!cleanRaw || !cleanBetter) {
      setPhraseMsg("请同时填好正面脱口气话和背面稳住重说句。");
      if (!cleanRaw) setCardFlipped(false);
      else setCardFlipped(true);
      return;
    }
    const normalizedScene = normalizeUnifiedPhraseScene(draftScene);
    onAddCustomSwap({
      id: `custom-${Date.now()}`,
      scene: normalizedScene,
      raw_phrase: cleanRaw,
      child_reaction: "你为自己定制的双面换法卡，可随时翻面回看或标为管用。",
      better_phrase: cleanBetter,
    });
    if (alsoSaveTonight) {
      onSaveTonightPhrase(cleanBetter);
    }
    setCardFlipped(true);
    setMintedStamp(true);
    onCompleteStep("l2", "phrases_card_minted");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.48 } });
    }
    setDraftRaw("");
    setPhraseMsg(
      alsoSaveTonight
        ? "已落印生成双面翻卡并收入「今晚试一句」，次日可在「沉淀」轻滑回访。"
        : "已生成双面翻卡并同步保存，可在「入门」翻卡或「沉淀」回访。",
    );
  }

  function handleFollowupSwipe(card: FollowupDeckCard, dir: InkSwipeDirection) {
    const item = card.followup;
    if (dir === "right") {
      onMarkPhraseEffective(item.betterPhrase, {
        scene: item.scene,
        raw_phrase: item.rawPhrase,
        source: "phrases_l3_followup",
        toggle: false,
      });
      onCompleteStep("l3", "phrases_marked_effective");
      if (!isQuietLocked) {
        particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.56, y: 0.38 } });
      }
      setFollowupNotice("已落印收入「我家管用话术本」，下次遇事可直接照着说。");
    } else {
      setTweakQueueIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
      setTweakTarget(item);
      setTweakDraftText(item.betterPhrase);
      setFollowupNotice("已在下方展开快捷微调，改成你平时开口更顺嘴的词句。");
    }
  }

  function handleSaveTweakedPhrase() {
    const clean = tweakDraftText.trim();
    if (!clean || !tweakTarget) return;
    onAddCustomSwap({
      id: `custom-tweak-${Date.now()}`,
      scene: normalizeUnifiedPhraseScene(tweakTarget.scene),
      raw_phrase: tweakTarget.rawPhrase || "刚才差点脱口而出的急话",
      child_reaction: "根据家里真实语境微调后的顺口版本。",
      better_phrase: clean,
    });
    onSaveTonightPhrase(clean);
    onCompleteStep("l3", "phrases_tweaked");
    if (!isQuietLocked) {
      particleRef.current?.trigger({ kind: "warm-seal", origin: { x: 0.5, y: 0.5 } });
    }
    setTweakTarget(null);
    setTweakDraftText("");
    setFollowupNotice("已保存更顺口的新版本并同步到「今晚试一句」。");
  }

  if (tier === "l2") {
    return (
      <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
        <InkParticleCanvas
          ref={particleRef}
          quietSafetyMode={quietSafetyMode}
          currentTension={currentTension}
        />

        {/* 1. Diary Quote Intake Strip */}
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <span className="cp-label">日记原话吸入与 3D 双面宣纸制卡台</span>
            <AppLink to="/companion/diary" className="cp-text-link">
              去记一件事 →
            </AppLink>
          </div>
          {!ownerUserId ? (
            <p className="cp-help">登录后可一键吸入近期日记原话，未登录也可直接在下方双面宣纸卡上书写。</p>
          ) : diarySnippets.length === 0 ? (
            <p className="cp-help">近期日记还没有可吸入的原话，可以直接在下方宣纸卡正面写一句急话。</p>
          ) : (
            <div className="cp-pills" role="group" aria-label="从近期日记吸入原话">
              {diarySnippets.map((snip) => (
                <button
                  key={snip.id}
                  type="button"
                  className={`cp-pill s17-w15-inhale-chip${draftRaw === snip.fullText ? " is-active" : ""}`}
                  onClick={() => handleInhaleDiaryQuote(snip.fullText, snip.scene)}
                >
                  {snip.scene}：{snip.shortLabel}
                </button>
              ))}
            </div>
          )}

          {/* Scene Chips */}
          <div className="cp-pills" role="group" aria-label="选择翻卡场景">
            {UNIFIED_PHRASE_SCENES.slice(0, 8).map((sc) => (
              <button
                key={sc}
                type="button"
                className={`cp-pill${draftScene === sc ? " is-active" : ""}`}
                aria-pressed={draftScene === sc}
                onClick={() => {
                  setDraftScene(sc);
                  const first = (SCENE_GENTLE_SUGGESTIONS[sc] || [])[0];
                  if (first) setDraftBetter(first);
                }}
              >
                {sc}
              </button>
            ))}
          </div>

          {/* 2. Interactive 3D Double-Sided Rice-Paper Flip Card Workbench */}
          <div
            className={`s17-w15-flip-scene${isQuietLocked ? " is-flat" : ""}`}
            key={`inhale-${inhaleSeq}`}
          >
            <div className={`s17-w15-flip-inner${cardFlipped ? " is-flipped" : ""}`}>
              {/* FRONT FACE: Warm Clay Impatient Phrase */}
              <div
                className="s17-w15-flip-face s17-w15-flip-face--front"
                aria-hidden={cardFlipped}
              >
                <div className="cp-row-between">
                  <span className="cp-row cp-row-tight">
                    <span className="cp-phrase-face-pill is-clay">正面原话</span>
                    <span className="cp-help">{draftScene}</span>
                  </span>
                  <button
                    type="button"
                    className="cp-topic-inline-action"
                    disabled={cardFlipped}
                    onClick={() => setCardFlipped(true)}
                  >
                    翻到背面改写 ↻
                  </button>
                </div>

                <label className="cp-label" htmlFor="l2-phrase-raw">
                  容易脱口而出的急话
                </label>
                <input
                  id="l2-phrase-raw"
                  type="text"
                  className="cp-input"
                  value={draftRaw}
                  onChange={(e) => {
                    setDraftRaw(e.target.value);
                    setMintedStamp(false);
                  }}
                  placeholder="点上方日记原话吸入，或写一句平时最容易冲口而出的话"
                />

                <div className="cp-row-between">
                  <span className="cp-help">写好原话后翻面，给它配一句顺口重说版</span>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    disabled={cardFlipped}
                    onClick={() => setCardFlipped(true)}
                  >
                    翻到背面写稳住版 ↻
                  </button>
                </div>
              </div>

              {/* BACK FACE: Celadon-Trimmed Calm Replacement */}
              <div
                className="s17-w15-flip-face s17-w15-flip-face--back"
                aria-hidden={!cardFlipped}
              >
                <div className="cp-row-between">
                  <span className="cp-row cp-row-tight">
                    <span className="cp-phrase-face-pill is-celadon">背面换法</span>
                    <span className="cp-help">{draftScene}</span>
                  </span>
                  <div className="cp-row cp-row-tight">
                    <InkStampSeal
                      label="已入今晚试"
                      stamped={mintedStamp}
                      tone="celadon"
                      size="sm"
                      quietSafetyMode={quietSafetyMode}
                      currentTension={currentTension}
                    />
                    <button
                      type="button"
                      className="cp-topic-inline-action"
                      disabled={!cardFlipped}
                      onClick={() => setCardFlipped(false)}
                    >
                      翻回正面 ↻
                    </button>
                  </div>
                </div>

                {draftRaw.trim() ? (
                  <p className="cp-help s17-w15-front-echo">原话：{draftRaw.trim()}</p>
                ) : null}

                <div className="cp-pills" role="group" aria-label="轻点套用稳住重说参考">
                  {gentleSuggestions.map((sg) => (
                    <button
                      key={sg}
                      type="button"
                      className={`cp-pill${draftBetter === sg ? " is-active" : ""}`}
                      disabled={!cardFlipped}
                      onClick={() => {
                        setDraftBetter(sg);
                        setMintedStamp(false);
                      }}
                    >
                      {sg.length > 18 ? `${sg.slice(0, 18)}…` : sg}
                    </button>
                  ))}
                </div>

                <label className="cp-label" htmlFor="l2-phrase-better">
                  停三秒后的稳住重说版
                </label>
                <textarea
                  id="l2-phrase-better"
                  className="cp-textarea cp-phrase-composer-textarea"
                  value={draftBetter}
                  onChange={(e) => {
                    setDraftBetter(e.target.value);
                    setMintedStamp(false);
                  }}
                  placeholder="写一句既守住边界又不伤关系的顺口回应"
                />

                <div className="cp-row cp-row-tight">
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    disabled={!cardFlipped}
                    onClick={() => handleMintCard(true)}
                  >
                    落印制卡并收入今晚试
                  </button>
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline cp-btn-sm"
                    disabled={!cardFlipped}
                    onClick={() => handleMintCard(false)}
                  >
                    仅存双面翻卡
                  </button>
                </div>
              </div>
            </div>
          </div>

          {phraseMsg ? (
            <p className="cp-ws-inline-notice" role="status" aria-live="polite">
              {phraseMsg}
            </p>
          ) : null}
        </div>

        {/* Preserved 3-Second Reply Guides */}
        <div className="cp-ws-section-flat">
          <span className="cp-label">3 秒接话指南（孩子顶回来时怎样接住不升级）</span>
          <div className="cp-pills" role="group" aria-label="按场景筛选 3 秒接话指南">
            {replyGuideSceneTabs.map((sc) => (
              <button
                key={sc}
                type="button"
                className={`cp-pill${guideSceneFilter === sc ? " is-active" : ""}`}
                aria-pressed={guideSceneFilter === sc}
                onClick={() => setGuideSceneFilter(sc)}
              >
                {sc}
              </button>
            ))}
          </div>

          <div className="cp-ws-flat-list">
            {replyGuides.slice(0, 6).map((guide) => {
              const copyId = `rguide-${guide.id}`;
              return (
                <div key={guide.id} className="cp-ws-flat-row">
                  <div className="cp-row-between">
                    <span className="cp-ws-soft-tag">{guide.scene}</span>
                    <div className="cp-topic-tonight-actions">
                      <button
                        type="button"
                        className="cp-topic-inline-action"
                        onClick={() => onCopyText(copyId, guide.reply)}
                      >
                        {copiedKey === copyId ? "已复制" : "复制接话"}
                      </button>
                      <button
                        type="button"
                        className="cp-topic-inline-action"
                        onClick={() => {
                          onSaveTonightPhrase(guide.reply);
                          onCompleteStep("l2", "phrases_guide_saved");
                          if (!isQuietLocked) {
                            particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.6 } });
                          }
                        }}
                      >
                        存今晚试一句
                      </button>
                    </div>
                  </div>
                  <p className="cp-help">{guide.trigger}</p>
                  <p className="cp-topic-snapshot-note">{guide.reply}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ==================== L3: 沉淀 双面轻滑回访台 + 完整保留既有管用库与复制收藏 ====================
  return (
    <div className="cp-stack cp-ws-tier-body s17-w15-ink-host" data-quiet-safety={isQuietLocked ? "true" : undefined}>
      <InkParticleCanvas
        ref={particleRef}
        quietSafetyMode={quietSafetyMode}
        currentTension={currentTension}
      />

      {/* Interactive Next-Day Swipe Review Deck */}
      <div className="cp-ws-section-flat">
        <div className="cp-row-between">
          <span className="cp-label">次日轻滑回访台：试过的顺口话右划落印「管用」</span>
          <span className="cp-help cp-tabular">已标管用 {effectivePhrases.length} 句</span>
        </div>

        {followupItems.length === 0 ? (
          <div className="cp-stack-sm">
            <p className="cp-help">
              先在「入门」收藏一句「今晚试一句」或在「深化」制一张双面翻卡，次日就可以来这里轻滑回访。
            </p>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => onSwitchTier("l1")}
              >
                回「入门」挑一句今晚试试
              </button>
            </div>
          </div>
        ) : (
          <InkSwipeCardDeck
            items={pendingDeckItems}
            onSwipe={handleFollowupSwipe}
            ariaLabel="次日话术轻滑回访叠牌"
            quietSafetyMode={quietSafetyMode}
            currentTension={currentTension}
            actions={{
              left: { label: "再改顺口点", tone: "warm" },
              right: { label: "试过了，管用", tone: "celadon" },
            }}
            emptyState={
              <div className="s17-w15-deck-done">
                <p className="cp-help">
                  待回访的句子已经整理好了，随时可在下方话术本里复制或补充新句。
                </p>
                <div className="cp-row cp-row-tight">
                  {tweakQueueIds.length > 0 ? (
                    <button
                      type="button"
                      className="cp-btn cp-btn-outline cp-btn-sm"
                      onClick={() => setTweakQueueIds([])}
                    >
                      再看一遍刚才待改的句
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="cp-btn cp-btn-ghost cp-btn-sm"
                    onClick={() => onSwitchTier("l2")}
                  >
                    去「深化」新制一张双面卡
                  </button>
                </div>
              </div>
            }
            renderCard={(card) => (
              <div className="s17-w15-review-card">
                <div className="cp-row-between">
                  <span className="cp-ws-soft-tag">
                    {card.followup.scene}（{card.followup.sourceLabel}）
                  </span>
                  <span className="cp-help">左划微调 / 右划入管用库</span>
                </div>
                {card.followup.rawPhrase ? (
                  <p className="cp-help">原话：{card.followup.rawPhrase}</p>
                ) : null}
                <p className="cp-quote-serif s17-w15-soothe-quote">“{card.followup.betterPhrase}”</p>
              </div>
            )}
          />
        )}

        {/* Inline Quick-Tweak Drawer Triggered by Left Swipe */}
        {tweakTarget ? (
          <div className="s17-w15-tweak-drawer">
            <div className="cp-row-between">
              <strong>改成更贴近你家口气的说法（{tweakTarget.scene}）</strong>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={() => setTweakTarget(null)}
              >
                收起
              </button>
            </div>
            <textarea
              className="cp-textarea cp-phrase-composer-textarea"
              value={tweakDraftText}
              onChange={(e) => setTweakDraftText(e.target.value)}
              aria-label="微调为更顺口的话术"
            />
            <div className="cp-row cp-row-tight">
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={handleSaveTweakedPhrase}
              >
                保存顺口新版本并存今晚试
              </button>
            </div>
          </div>
        ) : null}

        {followupNotice ? (
          <p className="cp-ws-inline-notice" role="status" aria-live="polite">
            {followupNotice}
          </p>
        ) : null}
      </div>

      {/* Preserved Celadon-Trimmed Collectible Effective Gallery */}
      {effectivePhrases.length > 0 ? (
        <div className="cp-ws-section-flat">
          <div className="cp-row-between">
            <span className="cp-label">我家验证过管用的话术本</span>
            <span className="cp-help cp-tabular">{effectivePhrases.length} 句珍藏</span>
          </div>
          <div className="s17-w15-collect-grid">
            {effectivePhrases.slice(0, 8).map((ep) => {
              const copyId = `ep-${ep.id}`;
              return (
                <div key={ep.id} className="s17-w15-collect-card">
                  <div className="cp-row-between">
                    <span className="cp-ws-soft-tag">{ep.scene}</span>
                    <InkStampSeal
                      label="我家管用"
                      tone="celadon"
                      size="sm"
                      quietSafetyMode={quietSafetyMode}
                      currentTension={currentTension}
                    />
                  </div>
                  <p className="cp-topic-snapshot-note">“{ep.text}”</p>
                  <div className="cp-row-between">
                    <span className="cp-help">已验证顺手</span>
                    <button
                      type="button"
                      className="cp-topic-inline-action"
                      onClick={() => onCopyText(copyId, ep.text)}
                    >
                      {copiedKey === copyId ? "已复制" : "复制这句"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Preserved Complete Followup Items Status Archive */}
      {followupItems.length > 0 ? (
        <div className="cp-ws-section-flat">
          <span className="cp-label">全部回访清单与状态切换</span>
          <div className="cp-ws-flat-list">
            {followupItems.map((item) => (
              <div key={item.id} className="cp-ws-flat-row">
                <div className="cp-row-between">
                  <span className="cp-ws-soft-tag">
                    {item.scene}（{item.sourceLabel}）
                  </span>
                  <button
                    type="button"
                    className={`cp-btn cp-btn-sm ${
                      item.isEffective ? "cp-btn-tonal" : "cp-btn-outline"
                    }`}
                    aria-pressed={item.isEffective}
                    onClick={() => {
                      onMarkPhraseEffective(item.betterPhrase, {
                        scene: item.scene,
                        raw_phrase: item.rawPhrase,
                        source: "phrases_l3_followup",
                        toggle: true,
                      });
                      if (!item.isEffective) {
                        onCompleteStep("l3", "phrases_marked_effective");
                        if (!isQuietLocked) {
                          particleRef.current?.trigger({ kind: "celadon-spark", origin: { x: 0.5, y: 0.5 } });
                        }
                      }
                    }}
                  >
                    {item.isEffective ? "已标为管用" : "标为管用"}
                  </button>
                </div>
                {item.rawPhrase ? <p className="cp-help">原话：{item.rawPhrase}</p> : null}
                <p className="cp-topic-snapshot-note">“{item.betterPhrase}”</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
