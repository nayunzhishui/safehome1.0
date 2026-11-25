// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useEffect, useMemo, useState } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import { getUser } from "../../services/authState";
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
  return "此刻已经很高了，建议先点「3 秒急救」降一点温，再慢慢写。";
}

export function CompanionHomePage() {
  const location = useLocationState();
  const user = getUser();
  const { greeting, dateText } = useMemo(() => buildCompanionGreeting(new Date()), []);

  const [quickBundle, setQuickBundle] = useState<MergedQuickCardsBundle | null>(() => getCachedQuickCards());
  const [intensity, setIntensity] = useState<number>(5);
  const [sliderTouched, setSliderTouched] = useState(false);

  const [journey, setJourney] = useState<TodayJourneyResponse | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyError, setJourneyError] = useState("");

  const [thermoDay, setThermoDay] = useState<EmotionThermometerDayResponse | null>(null);
  const [recentDiaries, setRecentDiaries] = useState<DiaryRecord[]>([]);
  const [recentCheckins, setRecentCheckins] = useState<CheckinRecord[]>([]);
  const [overviewLoading, setOverviewLoading] = useState(false);

  const channelInfo = useMemo(() => {
    return rememberChannelFromSearch(location.search) || getSavedChannelAttribution();
  }, [location.search]);

  const localDraft = useMemo(() => detectLocalDiaryDraft(user?.id), [user?.id]);

  useEffect(() => {
    let active = true;
    getQuickCardsMerged()
      .then((bundle) => {
        if (!active) return;
        setQuickBundle(bundle);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const today = formatLocalDateKey();

    setJourneyLoading(true);
    setJourneyError("");
    getTodayJourney()
      .then((res) => {
        if (!active) return;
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
        if (!active) return;
        setJourneyLoading(false);
        setJourneyError(err instanceof Error ? err.message : "暂时没能整理今天的一小步。");
      });

    setOverviewLoading(true);
    Promise.all([
      getEmotionThermometerDay(today).catch(() => null),
      listDiaries({ limit: 3 }).catch(() => ({ items: [] })),
      listCheckins({ limit: 3 }).catch(() => ({ items: [] })),
    ]).then(([thermo, diariesRes, checkinsRes]) => {
      if (!active) return;
      setThermoDay(thermo);
      setRecentDiaries(diariesRes.items || []);
      setRecentCheckins(checkinsRes.items || []);
      setOverviewLoading(false);
    });

    return () => {
      active = false;
    };
  }, [user?.id]);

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

  const quickCardsFlat = useMemo(() => {
    if (!quickBundle) return [];
    return [...quickBundle.groups.heat, ...quickBundle.groups.after].slice(0, 4);
  }, [quickBundle]);

  return (
    <CompanionShell
      title={`${greeting}，${user?.nickname || user?.username || "先照顾好此刻的自己"}`}
      subtitle={`${dateText} · 一屏只做最顺手的一小步`}
    >
      {channelInfo && (
        <div className="cp-banner cp-banner-info" role="status">
          <span>{CHANNEL_WELCOME_LABELS[channelInfo.ch]}</span>
        </div>
      )}

      {/* Primary Action Card: Today's One Small Step (Single solid primary button on screen) */}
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
                "进入「松动完美」专题工坊，先动手切一张自我价值饼图，或把耳边的苛责音量拧小两格。"}
          </p>
        </div>

        {journeyLoading ? (
          <p className="cp-help">正在整理今天适合你的一小步…</p>
        ) : journeyError ? (
          <div className="cp-banner cp-banner-warn">
            <p style={{ margin: 0 }}>{journeyError}</p>
            <div>
              <AppLink to="/companion/topic" className="cp-btn cp-btn-primary">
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
          </div>
        ) : journey?.primary_action ? (
          <div className="cp-row">
            <button
              type="button"
              className="cp-btn cp-btn-primary"
              onClick={() => {
                const actionType = journey.primary_action?.type || "continue";
                trackProductEvent(
                  "journey_action_clicked",
                  { action: actionType, stage: "journey", status: "clicked", source: "today_journey" },
                  `journey_action_clicked:${actionType}:${formatLocalDateKey()}`,
                ).catch(() => {});
                navigate(mapMiniprogramUrlToWeb(journey.primary_action?.url || "/companion/diary"));
              }}
            >
              {journey.primary_action.button_label || "开始这一步"}
            </button>
            <AppLink to="/companion/topic" className="cp-btn cp-btn-secondary">
              进入松动完美工坊
            </AppLink>
          </div>
        ) : (
          <div className="cp-row">
            <AppLink to="/companion/topic" className="cp-btn cp-btn-primary">
              进入松动完美工坊
            </AppLink>
            <AppLink to="/companion/diary" className="cp-btn cp-btn-secondary">
              记一件小事
            </AppLink>
          </div>
        )}
      </section>

      {/* Split Row: Continuous Emotion Temperature Slider + Topic Direct Entry */}
      <div className="cp-grid-2">
        <section className="cp-card cp-stack" aria-labelledby="home-thermo-heading">
          <div className="cp-row-between">
            <div>
              <h2 id="home-thermo-heading" className="cp-card-title">
                此刻的情绪温度
              </h2>
              <p className="cp-help" style={{ marginTop: 2 }}>
                {user
                  ? latestThermo
                    ? `今日已记 ${thermoDay?.summary?.count ?? 0} 次，最近一次 ${latestThermo.intensity_level} / 10`
                    : "拖动滑轨感受此刻的紧绷程度（1 轻微 — 10 快压不住）"
                  : "拖动滑轨感受此刻状态，登录后可保存每日变化"}
              </p>
            </div>
            <strong style={{ fontSize: "1.35rem", color: "var(--cp-primary)", fontFamily: "var(--cp-font-serif)" }}>
              {intensity} / 10
            </strong>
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

          <p className="cp-help" style={{ color: intensity >= 8 ? "var(--cp-warm-ink)" : "var(--cp-ink-soft)" }}>
            {describeTemperature(intensity)}
          </p>

          <div className="cp-row">
            {intensity >= 8 ? (
              <button
                type="button"
                className="cp-btn cp-btn-warm cp-btn-sm"
                onClick={() => triggerQuickCardModal({ group: "heat" })}
              >
                先用 3 秒急救降温
              </button>
            ) : null}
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
          </div>
        </section>

        <section className="cp-card cp-stack" aria-labelledby="home-topic-heading">
          <div>
            <h2 id="home-topic-heading" className="cp-card-title">
              松动完美 · 专题交互工坊
            </h2>
            <p className="cp-help" style={{ marginTop: 4 }}>
              保留用心，不把“我是不是好妈妈”绑死在每一件小事上。同屏支持伴随引导、动手交互与写后即时回应。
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
              <span className="cp-help">48 组换法</span>
            </AppLink>
          </div>
        </section>
      </div>

      {/* Compact Quick Pause List (Hairline, no heavy card wall) */}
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

        {quickCardsFlat.length > 0 && (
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
        )}
      </section>

      {user && (
        <div className="cp-grid-2 cp-section-divider">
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
                      <p className="cp-help" style={{ marginTop: 2 }}>
                        {displayStoredEmotion(item.parent_emotion)}
                        {item.parent_emotion_intensity ? ` · 强度 ${item.parent_emotion_intensity}/10` : ""}
                      </p>
                      <p style={{ margin: "4px 0 0", fontSize: "0.9rem", color: "var(--cp-ink-soft)" }}>
                        {item.event_description.slice(0, 60)}
                        {item.event_description.length > 60 ? "…" : ""}
                      </p>
                    </div>
                    <span className="cp-help" style={{ flexShrink: 0 }}>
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
                      <p className="cp-help" style={{ marginTop: 2 }}>
                        {item.emotion_before != null || item.emotion_after != null
                          ? `练习前 ${item.emotion_before ?? "-"} → 练习后 ${item.emotion_after ?? "-"}${item.emotion_after === 0 ? "（平静）" : ""}`
                          : "已完成一次练习"}
                      </p>
                      {item.reflection && (
                        <p style={{ margin: "4px 0 0", fontSize: "0.9rem", color: "var(--cp-ink-soft)" }}>
                          {item.reflection.slice(0, 56)}
                          {item.reflection.length > 56 ? "…" : ""}
                        </p>
                      )}
                    </div>
                    <span className="cp-help" style={{ flexShrink: 0 }}>
                      {formatShortTime(item.created_at).slice(5, 16)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <p className="cp-boundary-note">
        本工具仅用于自我观察、情绪调节与日常沟通练习，不构成临床心理诊断、医疗建议或危机干预。
      </p>
    </CompanionShell>
  );
}
