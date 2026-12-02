// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处今日工作台（/companion）：恢复 11.25 原版双端同步工作台，按阶段三标准加固登录态同步、
// 异步竞态保护、高紧绷/高危直达免费紧急求助，并接入「5 秒 7 簇分诊」轻量直达入口。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  buildCompanionGreeting,
  CHANNEL_WELCOME_LABELS,
  displayStoredEmotion,
  formatLocalDateKey,
  getCachedQuickCards,
  getEmotionThermometerDay,
  getQuickCardsMerged,
  getSavedChannelAttribution,
  getTodayJourney,
  isHighRiskTriggered,
  listCheckins,
  listDiaries,
  mapMiniprogramUrlToWeb,
  rememberChannelFromSearch,
  trackProductEvent,
  type CheckinRecord,
  type DiaryRecord,
  type EmotionThermometerDayResponse,
  type MergedQuickCardsBundle,
  type TodayJourneyResponse,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";

const DIARY_DRAFT_STORAGE_PREFIX = "safehome:resilientDraft:diary:general";

interface LocalDiaryDraftSummary {
  savedAt: string;
  scenePreview: string;
}

function detectLocalDiaryDraft(userId?: string): LocalDiaryDraftSummary | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const key = `${DIARY_DRAFT_STORAGE_PREFIX}:user:${encodeURIComponent(userId)}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      ownerId?: string;
      savedAt?: string;
      values?: { eventDescription?: string; selectedScene?: string; customScene?: string };
    };
    if (!parsed || parsed.ownerId !== userId || !parsed.values) return null;
    const desc = String(parsed.values.eventDescription || "").trim();
    const scene = String(parsed.values.customScene || parsed.values.selectedScene || "").trim();
    if (!desc && !scene) return null;
    return {
      savedAt: parsed.savedAt || "",
      scenePreview: scene || desc.slice(0, 22),
    };
  } catch {
    return null;
  }
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(0, 16).replace("T", " ");
}

function describeTemperature(level: number): string {
  if (level <= 3) return "相对平稳，可以按自己的节奏挑一个小练习。";
  if (level <= 6) return "有点绷紧，先停一拍再决定要不要回应。";
  if (level <= 7) return "情绪偏高，先照顾好呼吸和身体，不必急着讲道理。";
  return "此刻紧绷分已经较高，先点「3 秒急救」慢下来，若感到撑不住可直接打开免费紧急求助。";
}

export function CompanionHomePage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";
  const { greeting, dateText } = useMemo(() => buildCompanionGreeting(new Date()), []);

  const [quickBundle, setQuickBundle] = useState<MergedQuickCardsBundle | null>(() => getCachedQuickCards());
  const [intensity, setIntensity] = useState<number>(5);
  const [sliderTouched, setSliderTouched] = useState(false);

  const [journey, setJourney] = useState<TodayJourneyResponse | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyError, setJourneyError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  const [thermoDay, setThermoDay] = useState<EmotionThermometerDayResponse | null>(null);
  const [recentDiaries, setRecentDiaries] = useState<DiaryRecord[]>([]);
  const [recentCheckins, setRecentCheckins] = useState<CheckinRecord[]>([]);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState("");

  const mountedRef = useRef(true);
  const journeyReqSeqRef = useRef(0);
  const overviewReqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const channelInfo = useMemo(() => {
    return rememberChannelFromSearch(location.search) || getSavedChannelAttribution();
  }, [location.search]);

  const localDraft = useMemo(() => detectLocalDiaryDraft(userId), [userId]);

  useEffect(() => {
    let cancelled = false;
    getQuickCardsMerged()
      .then((bundle) => {
        if (cancelled) return;
        setQuickBundle(bundle);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const loadJourney = useCallback(() => {
    const seq = ++journeyReqSeqRef.current;
    if (!userId) {
      setJourney(null);
      setJourneyLoading(false);
      setJourneyError("");
      return;
    }
    const today = formatLocalDateKey();
    setJourneyLoading(true);
    setJourneyError("");
    getTodayJourney()
      .then((res) => {
        if (!mountedRef.current || seq !== journeyReqSeqRef.current) return;
        setJourney(res);
        setJourneyLoading(false);
        if (res?.primary_action?.type) {
          const eventId = `journey_action_impression:${res.primary_action.type}:${today}`;
          trackProductEvent(
            "journey_action_impression",
            { action: res.primary_action.type, stage: "journey", status: "shown", source: "today_journey" },
            eventId,
          ).catch(() => {});
        }
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== journeyReqSeqRef.current) return;
        setJourneyLoading(false);
        setJourneyError(err instanceof Error ? err.message : "暂时没能整理今天的一小步，请稍后重试。");
      });
  }, [userId]);

  const loadOverview = useCallback(() => {
    const seq = ++overviewReqSeqRef.current;
    if (!userId) {
      setThermoDay(null);
      setRecentDiaries([]);
      setRecentCheckins([]);
      setOverviewLoading(false);
      setOverviewError("");
      return;
    }
    const today = formatLocalDateKey();
    setOverviewLoading(true);
    setOverviewError("");

    let failedCount = 0;
    Promise.all([
      getEmotionThermometerDay(today).catch(() => {
        failedCount += 1;
        return null;
      }),
      listDiaries({ limit: 3 }).catch(() => {
        failedCount += 1;
        return { items: [] as DiaryRecord[] };
      }),
      listCheckins({ limit: 3 }).catch(() => {
        failedCount += 1;
        return { items: [] as CheckinRecord[] };
      }),
    ]).then(([thermo, diariesRes, checkinsRes]) => {
      if (!mountedRef.current || seq !== overviewReqSeqRef.current) return;
      setThermoDay(thermo);
      setRecentDiaries(diariesRes.items || []);
      setRecentCheckins(checkinsRes.items || []);
      setOverviewLoading(false);
      if (failedCount === 3) {
        setOverviewError("最近的记录暂时未能读取，请检查网络后重试。");
      }
    });
  }, [userId]);

  useEffect(() => {
    loadJourney();
    loadOverview();
  }, [loadJourney, loadOverview]);

  const handlePrimaryJourneyAction = () => {
    if (actionBusy || !journey?.primary_action) return;
    setActionBusy(true);
    try {
      const actionType = journey.primary_action.type || "continue";
      const targetUrl = mapMiniprogramUrlToWeb(journey.primary_action.url || "/companion/diary");
      trackProductEvent(
        "journey_action_clicked",
        { action: actionType, stage: "journey", status: "clicked", source: "today_journey" },
        `journey_action_clicked:${actionType}:${formatLocalDateKey()}`,
      ).catch(() => {});
      navigate(targetUrl);
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  };

  const protectedJourneyTypes = new Set([
    "read_feedback",
    "read_message",
    "training_paused",
    "training_stage_completed",
    "today_completed",
  ]);
  const serverActionType = journey?.primary_action?.type || "";
  const showDraftFirst = Boolean(user && localDraft && !protectedJourneyTypes.has(serverActionType));

  const latestThermo = thermoDay?.items?.length
    ? thermoDay.items[thermoDay.items.length - 1]
    : null;

  const hasHighRiskSignal = Boolean(
    isHighRiskTriggered(latestThermo) ||
      isHighRiskTriggered(recentDiaries[0]) ||
      journey?.state === "high_risk",
  );
  const isHighTension = intensity >= 8 || hasHighRiskSignal;

  const quickCardsFlat = useMemo(() => {
    if (!quickBundle) return [];
    return [...quickBundle.groups.heat, ...quickBundle.groups.after].slice(0, 4);
  }, [quickBundle]);

  return (
    <CompanionShell
      title={`${greeting}，${user?.nickname || user?.username || "先照顾好此刻的自己"}`}
      subtitle={`${dateText} · 心安处今日工作台 · 一屏只做最顺手的一小步`}
    >
      {channelInfo ? (
        <div className="cp-banner cp-banner-info" role="status">
          <span>{CHANNEL_WELCOME_LABELS[channelInfo.ch]}</span>
        </div>
      ) : null}

      {/* High-risk / High-tension gentle grounding notice */}
      {hasHighRiskSignal ? (
        <section className="cp-banner-safety" role="alert">
          <h3>此刻先放慢脚步，把现实里的安全放在第一位</h3>
          <p>
            {latestThermo?.safe_response ||
              recentDiaries[0]?.safe_response ||
              "你近期的记录包含需要优先关注安全的线索。现在不必勉强做常规练习，可以先稳住呼吸，或随时联系免费官方热线。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              打开免费紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
            <button
              type="button"
              className="cp-btn cp-btn-outline"
              onClick={() => triggerQuickCardModal({ group: "heat" })}
            >
              先做 3 秒呼吸着陆
            </button>
          </div>
        </section>
      ) : null}

      {/* Primary Action Card: Today's One Small Step */}
      <section className="cp-card cp-stack" aria-labelledby="home-journey-heading">
        <div>
          <span className="cp-kicker">今天的一小步</span>
          <h2 id="home-journey-heading" className="cp-card-title">
            {showDraftFirst && localDraft
              ? "继续刚才停下的情绪记录"
              : journey?.primary_action?.title || "给耳边的苛责声音，松一点绑"}
          </h2>
          <p className="cp-card-subtitle">
            {showDraftFirst && localDraft
              ? `上次写到「${localDraft.scenePreview}」，接着补一两句即可。`
              : journey?.primary_action?.description ||
                "进入「松动完美」专题工坊，先动手切一张自我价值饼图，或用 5 秒分诊拿一张今晚就能落地的 3 分钟微卡。"}
          </p>
        </div>

        {journeyLoading ? (
          <p className="cp-help" aria-live="polite">
            正在整理今天适合你的一小步…
          </p>
        ) : journeyError ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            <p className="cp-copy-flush">{journeyError}</p>
            <div className="cp-row">
              <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadJourney}>
                重新加载
              </button>
              <AppLink to="/companion/topic" className="cp-btn cp-btn-primary cp-btn-sm">
                进入松动完美工坊
              </AppLink>
            </div>
          </div>
        ) : showDraftFirst && localDraft ? (
          <div className="cp-row">
            <AppLink to="/companion/diary" className="cp-btn cp-btn-primary">
              继续记录
            </AppLink>
            <AppLink to="/companion/topic" className="cp-btn cp-btn-secondary">
              去松动完美工坊
            </AppLink>
            <AppLink to="/h5/triage" className="cp-btn cp-btn-ghost">
              5 秒 7 簇分诊
            </AppLink>
          </div>
        ) : journey?.primary_action ? (
          <div className="cp-row">
            <button
              type="button"
              className="cp-btn cp-btn-primary"
              disabled={actionBusy}
              onClick={handlePrimaryJourneyAction}
            >
              {actionBusy ? "正在前往…" : journey.primary_action.button_label || "开始这一步"}
            </button>
            <AppLink to="/companion/topic" className="cp-btn cp-btn-secondary">
              进入松动完美工坊
            </AppLink>
            <AppLink to="/h5/triage" className="cp-btn cp-btn-ghost">
              5 秒 7 簇分诊
            </AppLink>
          </div>
        ) : (
          <div className="cp-row">
            <AppLink to="/companion/topic" className="cp-btn cp-btn-primary">
              进入松动完美工坊
            </AppLink>
            <AppLink to="/h5/triage" className="cp-btn cp-btn-secondary">
              5 秒 7 簇分诊
            </AppLink>
            <AppLink to="/companion/diary" className="cp-btn cp-btn-ghost">
              记一件小事
            </AppLink>
          </div>
        )}
      </section>

      {/* Split Row: Continuous Emotion Temperature Slider + Topic & Triage Direct Entry */}
      <div className="cp-grid-2">
        <section className="cp-card cp-stack" aria-labelledby="home-thermo-heading">
          <div className="cp-row-between">
            <div>
              <h2 id="home-thermo-heading" className="cp-card-title">
                此刻的情绪温度
              </h2>
              <p className="cp-help cp-meta-tight">
                {user
                  ? latestThermo
                    ? `今日已记 ${thermoDay?.summary?.count ?? 0} 次，最近一次 ${latestThermo.intensity_level} / 10`
                    : "拖动滑轨感受此刻的紧绷程度（1 轻微 — 10 快压不住）"
                  : "拖动滑轨感受此刻状态，登录后可保存每日变化"}
              </p>
            </div>
            <strong className="cp-thermo-readout">{intensity} / 10</strong>
          </div>

          <div className="cp-field">
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={intensity}
              className="cp-range"
              aria-label="选择 1 到 10 的情绪温度"
              onChange={(event) => {
                setIntensity(Number(event.target.value));
                setSliderTouched(true);
              }}
            />
            <div className="cp-row-between cp-help">
              <span>1 · 较平稳</span>
              <span>5 · 有点紧绷</span>
              <span>10 · 快压不住</span>
            </div>
          </div>

          <p className={`cp-help cp-thermo-note${isHighTension ? " is-high" : ""}`}>
            {describeTemperature(intensity)}
          </p>

          {intensity >= 8 ? (
            <div className="cp-banner cp-banner-warn" role="status">
              <p className="cp-copy-soft">
                此刻情绪紧绷偏高，先给身体 60 秒缓一缓；如出现失控或安全担忧，可免登录直达官方热线。
              </p>
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-warm cp-btn-sm"
                  onClick={() => triggerQuickCardModal({ group: "heat" })}
                >
                  先用 3 秒急救降温
                </button>
                <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                  免费紧急求助
                </AppLink>
              </div>
            </div>
          ) : null}

          <div className="cp-row">
            <button
              type="button"
              className="cp-btn cp-btn-secondary cp-btn-sm"
              onClick={() =>
                navigate(
                  sliderTouched
                    ? `/companion/thermometer?intensity=${intensity}`
                    : "/companion/thermometer",
                )
              }
            >
              {sliderTouched ? `记下 ${intensity} 分` : "打开温度计"}
            </button>
            <AppLink to="/h5/triage" className="cp-btn cp-btn-outline cp-btn-sm">
              按眼下画面 5 秒分诊
            </AppLink>
          </div>
        </section>

        <section className="cp-card cp-stack" aria-labelledby="home-topic-heading">
          <div>
            <h2 id="home-topic-heading" className="cp-card-title">
              松动完美 · 专题交互工坊与轻入口
            </h2>
            <p className="cp-help cp-meta-offset">
              保留用心，不把“我是不是好家长”绑死在每一件小事上。同屏支持伴随引导、动手交互与写后即时回应。
            </p>
          </div>

          <div className="cp-hairline-list">
            <AppLink to="/companion/topic?workshop=pie" className="cp-hairline-row">
              <span>01 · 自我价值饼图工坊</span>
              <span className="cp-help">拖动切分</span>
            </AppLink>
            <AppLink to="/companion/topic?workshop=referee" className="cp-hairline-row">
              <span>02 · 内在裁判调音台</span>
              <span className="cp-help">调小音量</span>
            </AppLink>
            <AppLink to="/companion/topic?workshop=experiment" className="cp-hairline-row">
              <span>03 · 微瑕实验对照尺</span>
              <span className="cp-help">担心 vs 实际</span>
            </AppLink>
            <AppLink to="/companion/topic?workshop=up" className="cp-hairline-row">
              <span>04 · 先降温，再对自己说</span>
              <span className="cp-help">呼吸与翻转</span>
            </AppLink>
            <AppLink to="/companion/topic?workshop=phrases" className="cp-hairline-row">
              <span>05 · 气话换法翻卡</span>
              <span className="cp-help">80 组换法</span>
            </AppLink>
            <AppLink to="/h5/triage" className="cp-hairline-row">
              <span>06 · 5 秒 7 簇分诊体验</span>
              <span className="cp-help">3 分钟微动作</span>
            </AppLink>
          </div>
        </section>
      </div>

      {/* Compact Quick Pause List */}
      <section className="cp-section-divider cp-stack-sm" aria-labelledby="home-quick-heading">
        <div className="cp-row-between">
          <div>
            <h2 id="home-quick-heading" className="cp-card-title">
              情绪上来时，随时点开 3 秒急救
            </h2>
            <p className="cp-help">免登录可用，直接进入分步呼吸与暂停引导。</p>
          </div>
          <button
            type="button"
            className="cp-btn cp-btn-outline cp-btn-sm"
            onClick={() => triggerQuickCardModal({ group: "heat" })}
          >
            打开全部急救卡
          </button>
        </div>

        {quickCardsFlat.length > 0 ? (
          <div className="cp-grid-2">
            {quickCardsFlat.map((card) => (
              <button
                key={card.id}
                type="button"
                className="cp-quick-card-btn"
                onClick={() => triggerQuickCardModal({ group: card.group, cardId: card.id })}
              >
                <div className="cp-row-between">
                  <strong>{card.title}</strong>
                  <span>约 {card.duration_minutes} 分钟</span>
                </div>
                <span>{card.group === "heat" ? "在气头上 · 先稳住身体" : "冲突过后 · 温和修复"}</span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {user ? (
        <div className="cp-stack-sm cp-section-divider">
          {overviewError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              <p className="cp-copy-flush">{overviewError}</p>
              <div>
                <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadOverview}>
                  重新加载最近记录
                </button>
              </div>
            </div>
          ) : null}

          <div className="cp-grid-2">
            <section className="cp-stack-sm" aria-labelledby="home-recent-diaries">
              <div className="cp-row-between">
                <h2 id="home-recent-diaries" className="cp-card-title">
                  最近的情绪记录
                </h2>
                <AppLink to="/companion/diary" className="cp-text-link">
                  去记录
                </AppLink>
              </div>
              {overviewLoading ? (
                <p className="cp-help">加载中…</p>
              ) : recentDiaries.length === 0 ? (
                <p className="cp-help">还没有情绪记录，遇到亲子波折后写下两三句即可开始。</p>
              ) : (
                <div className="cp-timeline">
                  {recentDiaries.map((item) => (
                    <div key={item.id} className="cp-timeline-item">
                      <div>
                        <strong>{item.scene || "亲子互动"}</strong>
                        <p className="cp-help cp-meta-tight">
                          {displayStoredEmotion(item.parent_emotion)}
                          {item.parent_emotion_intensity ? ` · 强度 ${item.parent_emotion_intensity}/10` : ""}
                        </p>
                        <p className="cp-copy-soft cp-meta-offset">
                          {item.event_description.slice(0, 60)}
                          {item.event_description.length > 60 ? "…" : ""}
                        </p>
                      </div>
                      <span className="cp-help cp-meta-nowrap">
                        {formatShortTime(item.created_at).slice(5, 16)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="cp-stack-sm" aria-labelledby="home-recent-checkins">
              <div className="cp-row-between">
                <h2 id="home-recent-checkins" className="cp-card-title">
                  最近的练习记录
                </h2>
                <AppLink to="/companion/training" className="cp-text-link">
                  去练习
                </AppLink>
              </div>
              {overviewLoading ? (
                <p className="cp-help">加载中…</p>
              ) : recentCheckins.length === 0 ? (
                <p className="cp-help">还没有练习记录，可以从上面的「松动完美」工坊开始。</p>
              ) : (
                <div className="cp-timeline">
                  {recentCheckins.map((item) => (
                    <div key={item.id} className="cp-timeline-item">
                      <div>
                        <strong>完成一次陪伴练习</strong>
                        <p className="cp-help cp-meta-tight">
                          {item.emotion_before != null || item.emotion_after != null
                            ? `练习前 ${item.emotion_before ?? "-"} → 练习后 ${item.emotion_after ?? "-"}${item.emotion_after === 0 ? "（平静）" : ""}`
                            : "已完成一次练习"}
                        </p>
                        {item.reflection ? (
                          <p className="cp-copy-soft cp-meta-offset">
                            {item.reflection.slice(0, 56)}
                            {item.reflection.length > 56 ? "…" : ""}
                          </p>
                        ) : null}
                      </div>
                      <span className="cp-help cp-meta-nowrap">
                        {formatShortTime(item.created_at).slice(5, 16)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      <p className="cp-boundary-note">
        心安处仅用于自我观察、情绪调节与日常沟通练习，不构成临床心理诊断、医疗建议或危机干预；遇到危险请直接打开「免费紧急求助」联系 12356 / 120 / 110 / 12338。
      </p>
    </CompanionShell>
  );
}
