// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 心安处情绪温度计（/companion/thermometer）：恢复 11.25 原版三维度 + 个人锚点 + 当日 SVG 曲线，
// 按阶段三标准加固登录态同步、异步竞态守卫、高危与 8–10 分温和着陆提示、全令牌着色与 >=44px 触控。
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  createEmotionThermometer,
  formatLocalDateKey,
  getEmotionThermometerDay,
  getThermometerAnchors,
  isHighRiskTriggered,
  saveMyThermometerAnchors,
  type EmotionThermometerDayResponse,
  type EmotionThermometerRecord,
  type PersonalThermometerAnchor,
  type ThermometerAnchorBand,
} from "../../services/domains/parentCompanionApi";
import { CompanionShell, triggerQuickCardModal } from "../../components/CompanionShell";

const QUICK_EMOTION_LABELS = ["着急", "烦躁", "生气", "委屈", "疲惫", "担心", "平静", "欣慰"] as const;

function clampLevel(val: number): number {
  return Math.max(1, Math.min(10, Math.round(val)));
}

function formatClock(iso?: string): string {
  if (!iso) return "";
  const match = String(iso).match(/T(\d{2}:\d{2})/);
  return match ? match[1] : String(iso).slice(11, 16);
}

interface ChartPoint {
  record: EmotionThermometerRecord;
  x: number;
  y: number;
  timeLabel: string;
}

function buildSvgPoints(items: EmotionThermometerRecord[]): ChartPoint[] {
  const width = 620;
  const height = 220;
  const padLeft = 40;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 34;
  const usableW = width - padLeft - padRight;
  const usableH = height - padTop - padBottom;

  return items.map((record, idx) => {
    const x =
      items.length === 1
        ? padLeft + usableW / 2
        : padLeft + (idx / (items.length - 1)) * usableW;
    const clamped = Math.max(1, Math.min(10, Number(record.intensity_level) || 1));
    const y = padTop + ((10 - clamped) / 9) * usableH;
    return {
      record,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      timeLabel: formatClock(record.created_at),
    };
  });
}

export function CompanionThermometerPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const location = useLocationState();
  const user = getUser();
  const userId = user?.id || "";

  const initialIntensity = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    const n = Number(sp.get("intensity"));
    return Number.isFinite(n) && n >= 1 && n <= 10 ? Math.round(n) : 5;
  }, [location.search]);

  const [date, setDate] = useState<string>(() => formatLocalDateKey());
  const [intensityLevel, setIntensityLevel] = useState<number>(initialIntensity);
  const [valenceLevel, setValenceLevel] = useState<number>(5);
  const [arousalLevel, setArousalLevel] = useState<number>(5);
  const [controlLevel, setControlLevel] = useState<number>(5);
  const [emotionLabel, setEmotionLabel] = useState("");
  const [briefText, setBriefText] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [latestSaved, setLatestSaved] = useState<EmotionThermometerRecord | null>(null);

  const [dayData, setDayData] = useState<EmotionThermometerDayResponse | null>(null);
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState("");
  const [selectedPointId, setSelectedPointId] = useState<string>("");

  const [anchorBands, setAnchorBands] = useState<ThermometerAnchorBand[]>([]);
  const [personalAnchors, setPersonalAnchors] = useState<PersonalThermometerAnchor[]>([]);
  const [anchorsError, setAnchorsError] = useState("");
  const [anchorSaving, setAnchorSaving] = useState(false);
  const [anchorNotice, setAnchorNotice] = useState("");
  const [anchorError, setAnchorError] = useState("");
  const [anchorSafeResponse, setAnchorSafeResponse] = useState("");

  const mountedRef = useRef(true);
  const anchorsReqSeqRef = useRef(0);
  const dayReqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setIntensityLevel(initialIntensity);
  }, [initialIntensity]);

  // Reset transient per-account state on user switch / logout
  useEffect(() => {
    setLatestSaved(null);
    setSaveError("");
    setAnchorNotice("");
    setAnchorError("");
    setAnchorSafeResponse("");
    if (!userId) {
      setDayData(null);
      setDayError("");
      setSelectedPointId("");
      setPersonalAnchors([]);
    }
  }, [userId]);

  const loadAnchors = useCallback(() => {
    const seq = ++anchorsReqSeqRef.current;
    setAnchorsError("");
    getThermometerAnchors()
      .then((res) => {
        if (!mountedRef.current || seq !== anchorsReqSeqRef.current) return;
        setAnchorBands(res.bands || []);
        setPersonalAnchors(res.mine || []);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || seq !== anchorsReqSeqRef.current) return;
        setAnchorsError(err instanceof Error ? err.message : "参考刻度暂时未能读取。");
      });
  }, []);

  useEffect(() => {
    loadAnchors();
  }, [loadAnchors, userId]);

  const loadDay = useCallback(
    (targetDate: string) => {
      const seq = ++dayReqSeqRef.current;
      if (!userId) {
        setDayData(null);
        setSelectedPointId("");
        setDayLoading(false);
        setDayError("");
        return;
      }
      setDayLoading(true);
      setDayError("");
      getEmotionThermometerDay(targetDate)
        .then((res) => {
          if (!mountedRef.current || seq !== dayReqSeqRef.current) return;
          setDayData(res);
          setSelectedPointId(res.items?.length ? res.items[res.items.length - 1].id : "");
          setDayLoading(false);
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || seq !== dayReqSeqRef.current) return;
          setDayLoading(false);
          setDayError(err instanceof Error ? err.message : "当日温度记录读取失败，请重试。");
        });
    },
    [userId],
  );

  useEffect(() => {
    loadDay(date);
  }, [date, loadDay]);

  const activeBand = useMemo(() => {
    return anchorBands.find((b) => intensityLevel >= b.min && intensityLevel <= b.max) || null;
  }, [anchorBands, intensityLevel]);

  const points = useMemo(() => buildSvgPoints(dayData?.items || []), [dayData?.items]);
  const selectedPoint = useMemo(
    () => points.find((p) => p.record.id === selectedPointId) || points[points.length - 1] || null,
    [points, selectedPointId],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const record = await createEmotionThermometer({
        intensity_level: intensityLevel,
        valence_level: valenceLevel,
        arousal_level: arousalLevel,
        control_level: controlLevel,
        emotion_label: emotionLabel.trim(),
        brief_text: briefText.trim(),
      });
      if (!mountedRef.current) return;
      setLatestSaved(record);
      setEmotionLabel("");
      setBriefText("");
      const today = formatLocalDateKey();
      setDate(today);
      loadDay(today);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setSaveError(err instanceof Error ? err.message : "这次记录没能保存，请检查网络后重试。");
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleAddAnchorRow = () => {
    if (personalAnchors.length >= 3) return;
    const used = new Set(personalAnchors.map((a) => a.level));
    const defaultLevel = [8, 5, 3, 10, 6, 4, 2, 1, 7, 9, 0].find((lv) => !used.has(lv)) ?? 8;
    setPersonalAnchors([...personalAnchors, { level: defaultLevel, text: "" }]);
    setAnchorNotice("");
    setAnchorError("");
  };

  const handleUpdateAnchor = (index: number, patch: Partial<PersonalThermometerAnchor>) => {
    setPersonalAnchors((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    setAnchorNotice("");
    setAnchorError("");
  };

  const handleRemoveAnchor = (index: number) => {
    setPersonalAnchors((prev) => prev.filter((_, idx) => idx !== index));
    setAnchorNotice("");
    setAnchorError("");
  };

  const handleSaveAnchors = async () => {
    if (anchorSaving) return;
    const cleaned = personalAnchors
      .map((item) => ({ level: Math.max(0, Math.min(10, Math.round(item.level))), text: item.text.trim() }))
      .filter((item) => item.text.length > 0);

    const seen = new Set<number>();
    for (const item of cleaned) {
      if (seen.has(item.level)) {
        setAnchorError(`刻度 ${item.level} 分重复了，请为每条锚点选择不同分数。`);
        return;
      }
      if (item.text.length > 40) {
        setAnchorError("每条自定义刻度描述请控制在 40 字以内。");
        return;
      }
      seen.add(item.level);
    }

    setAnchorSaving(true);
    setAnchorError("");
    setAnchorNotice("");
    setAnchorSafeResponse("");
    try {
      const res = await saveMyThermometerAnchors(cleaned);
      if (!mountedRef.current) return;
      setPersonalAnchors(res.anchors || cleaned);
      setAnchorNotice("已保存你的专属刻度锚点。");
      if (isHighRiskTriggered(res)) {
        setAnchorSafeResponse(
          res.safe_response ||
            "你刚刚写下的内容提示可能存在现实安全压力。请优先联系现实中可信任的人或前往紧急求助页面。",
        );
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setAnchorError(err instanceof Error ? err.message : "刻度锚点保存失败，请稍后重试。");
    } finally {
      if (mountedRef.current) setAnchorSaving(false);
    }
  };

  const savedHighRisk = Boolean(isHighRiskTriggered(latestSaved) || latestSaved?.risk_level === "high");

  return (
    <CompanionShell
      title="情绪温度计"
      subtitle="只和自己比较，10 秒标出此刻的情绪强度与身体状态"
      requireAuth
      authPromptTitle="登录后记录你的情绪温度曲线"
      authPromptDescription="你的每日情绪温度记录和专属刻度锚点只保存在当前账号下，帮助你在复盘时看见真实的波动规律。"
    >
      {/* High-risk safety circuit breaker */}
      {savedHighRisk || anchorSafeResponse ? (
        <section className="cp-banner-safety" role="alert">
          <h3>我们先一起把安全放在第一位</h3>
          <p>
            {latestSaved?.safe_response ||
              anchorSafeResponse ||
              "你刚刚记录的内容包含需要优先关注安全的线索。现在不需要勉强做常规练习，请先联系身边可信赖的人或查看紧急求助资源。"}
          </p>
          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              立即打开紧急求助（12356 / 120 / 110 / 12338）
            </AppLink>
            <AppLink to="/companion/supervision" className="cp-btn cp-btn-outline">
              提交人工督导关注
            </AppLink>
          </div>
        </section>
      ) : null}

      <div className="cp-split-main-aside">
        {/* Left: Thermometer Submission Form */}
        <form className="cp-card cp-stack" onSubmit={handleSubmit}>
          <div className="cp-row-between">
            <div>
              <span className="cp-kicker">记录此刻</span>
              <h2 className="cp-card-title">当前情绪强度：{intensityLevel} / 10</h2>
              {activeBand ? (
                <p className="cp-card-subtitle">参考刻度：{activeBand.label}</p>
              ) : null}
            </div>
            <div className="cp-row">
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                onClick={() => setIntensityLevel((v) => clampLevel(v - 1))}
                aria-label="降低 1 分"
              >
                -1
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                onClick={() => setIntensityLevel((v) => clampLevel(v + 1))}
                aria-label="升高 1 分"
              >
                +1
              </button>
            </div>
          </div>

          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={intensityLevel}
            onChange={(e) => setIntensityLevel(clampLevel(Number(e.target.value)))}
            className="cp-range"
            aria-label="情绪强度 1 到 10"
          />

          <div className="cp-score-grid-10" role="group" aria-label="点选情绪强度 1 到 10 分">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((lv) => (
              <button
                key={lv}
                type="button"
                className={`cp-score-btn${intensityLevel === lv ? " is-active" : ""}`}
                aria-pressed={intensityLevel === lv}
                onClick={() => setIntensityLevel(lv)}
              >
                {lv}
              </button>
            ))}
          </div>

          {/* Gentle grounding prompt for high tension 8-10 */}
          {intensityLevel >= 8 ? (
            <div className="cp-banner cp-banner-warn" role="status">
              <p className="cp-copy-soft">
                你选择了 {intensityLevel} 分（高紧绷区间）。不急着分析对错，可以先用 3 秒急救缓一缓呼吸；如果此刻感觉很难独自承受，也可以直接打开紧急求助。
              </p>
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-warm cp-btn-sm"
                  onClick={() => triggerQuickCardModal({ group: "heat" })}
                >
                  先做 3 秒急救降温
                </button>
                <AppLink to="/emergency" className="cp-btn cp-btn-ghost is-risk cp-btn-sm">
                  紧急求助（12356 / 120 / 110 / 12338）
                </AppLink>
              </div>
            </div>
          ) : null}

          {/* 3 Dimension Sliders */}
          <div className="cp-thermo-dims">
            <div className="cp-thermo-dim cp-field">
              <div className="cp-row-between">
                <label className="cp-label" htmlFor="thermo-valence">
                  情绪愉悦度
                </label>
                <span className="cp-badge">{valenceLevel} / 10</span>
              </div>
              <input
                id="thermo-valence"
                type="range"
                min={1}
                max={10}
                value={valenceLevel}
                onChange={(e) => setValenceLevel(clampLevel(Number(e.target.value)))}
                className="cp-range"
              />
              <span className="cp-help">1 很不舒服 → 10 很舒畅</span>
            </div>

            <div className="cp-thermo-dim cp-field">
              <div className="cp-row-between">
                <label className="cp-label" htmlFor="thermo-arousal">
                  身体唤起度
                </label>
                <span className="cp-badge">{arousalLevel} / 10</span>
              </div>
              <input
                id="thermo-arousal"
                type="range"
                min={1}
                max={10}
                value={arousalLevel}
                onChange={(e) => setArousalLevel(clampLevel(Number(e.target.value)))}
                className="cp-range"
              />
              <span className="cp-help">1 沉重 → 10 心跳紧绷</span>
            </div>

            <div className="cp-thermo-dim cp-field">
              <div className="cp-row-between">
                <label className="cp-label" htmlFor="thermo-control">
                  此刻可控感
                </label>
                <span className="cp-badge">{controlLevel} / 10</span>
              </div>
              <input
                id="thermo-control"
                type="range"
                min={1}
                max={10}
                value={controlLevel}
                onChange={(e) => setControlLevel(clampLevel(Number(e.target.value)))}
                className="cp-range"
              />
              <span className="cp-help">1 快拉不住 → 10 还能稳住</span>
            </div>
          </div>

          {/* Emotion Label + Quick Chips */}
          <div className="cp-field">
            <label className="cp-label" htmlFor="thermo-emotion-label">
              给此刻的感受贴一个词（可选，最多 40 字）
            </label>
            <div className="cp-pills">
              {QUICK_EMOTION_LABELS.map((word) => (
                <button
                  key={word}
                  type="button"
                  className={`cp-pill${emotionLabel === word ? " is-active" : ""}`}
                  aria-pressed={emotionLabel === word}
                  onClick={() => setEmotionLabel(emotionLabel === word ? "" : word)}
                >
                  {word}
                </button>
              ))}
            </div>
            <input
              id="thermo-emotion-label"
              type="text"
              maxLength={40}
              value={emotionLabel}
              onChange={(e) => setEmotionLabel(e.target.value)}
              placeholder="也可以自己写，比如：有点心累、嘴上催着心里发虚"
              className="cp-input"
            />
          </div>

          <div className="cp-field">
            <label className="cp-label" htmlFor="thermo-brief">
              一句话备注（可选，最多 200 字）
            </label>
            <textarea
              id="thermo-brief"
              maxLength={200}
              value={briefText}
              onChange={(e) => setBriefText(e.target.value)}
              placeholder="比如：刚催了三次写作业，自己先停下来喝口水。"
              className="cp-textarea cp-textarea--compact"
            />
          </div>

          {saveError ? (
            <div className="cp-banner cp-banner-warn" role="alert">
              {saveError}
            </div>
          ) : null}

          <div className="cp-row-between">
            <span className="cp-help">仅用于自我观察，不作任何好坏评价。</span>
            <button type="submit" className="cp-btn cp-btn-primary" disabled={saving}>
              {saving ? "正在保存…" : "记录这一次"}
            </button>
          </div>

          {/* Non-judgmental Receipt */}
          {latestSaved?.receipt && !savedHighRisk ? (
            <div className="cp-card-tint cp-stack-sm" role="status">
              <div className="cp-row-between">
                <strong>已记下今天的第 {latestSaved.receipt.sequence_today} 次温度</strong>
                <button
                  type="button"
                  className="cp-btn cp-btn-ghost cp-btn-sm"
                  onClick={() => setLatestSaved(null)}
                >
                  收起
                </button>
              </div>
              {latestSaved.receipt.messages.map((msg, i) => (
                <p key={i} className="cp-copy-soft">
                  {msg}
                </p>
              ))}
              <div className="cp-row cp-meta-offset">
                <AppLink to="/companion/training" className="cp-btn cp-btn-secondary cp-btn-sm">
                  挑一张小练习
                </AppLink>
                <AppLink to="/companion/diary" className="cp-btn cp-btn-outline cp-btn-sm">
                  写成一条事件日记
                </AppLink>
              </div>
            </div>
          ) : null}
        </form>

        {/* Right: 4-Band Reference & Personal 3 Anchors Editor */}
        <aside className="cp-stack">
          <section className="cp-card cp-stack-sm" aria-labelledby="anchor-bands-heading">
            <h2 id="anchor-bands-heading" className="cp-card-title">
              0–10 分参考刻度说明
            </h2>
            <p className="cp-help">
              参照物是你自己，不和别人比。日常温度记录为 1–10 分，0 分用于个人锚点与练习前后打卡中表示“平静”。
            </p>
            {anchorsError ? (
              <div className="cp-banner cp-banner-warn" role="alert">
                <p className="cp-copy-flush">{anchorsError}</p>
                <div>
                  <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={loadAnchors}>
                    重新加载刻度
                  </button>
                </div>
              </div>
            ) : (
              <div className="cp-hairline-list">
                {anchorBands.map((band) => {
                  const isCurrent = intensityLevel >= band.min && intensityLevel <= band.max;
                  return (
                    <div
                      key={`${band.min}-${band.max}`}
                      className={`cp-thermo-band${isCurrent ? " is-current" : ""}`}
                    >
                      <div className="cp-row-between">
                        <strong>
                          {band.min === band.max ? `${band.min} 分` : `${band.min}–${band.max} 分`}
                        </strong>
                        {isCurrent ? (
                          <span className="cp-thermo-band-current">当前所在档</span>
                        ) : null}
                      </div>
                      <p className="cp-copy-soft cp-meta-tight">{band.label}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="cp-card cp-stack-sm" aria-labelledby="my-anchors-heading">
            <div className="cp-row-between">
              <div>
                <h2 id="my-anchors-heading" className="cp-card-title">
                  我的专属刻度锚点（最多 3 条）
                </h2>
                <p className="cp-help">写下你自己的几分长什么样，比如“8 分：开始反复叹气、语速变快”。</p>
              </div>
            </div>

            <div className="cp-stack-sm">
              {personalAnchors.length === 0 ? (
                <p className="cp-help">还没有写个人锚点，点下方按钮添加一条试试。</p>
              ) : (
                personalAnchors.map((item, idx) => (
                  <div key={idx} className="cp-card-soft cp-card-compact cp-stack-sm">
                    <div className="cp-row-between">
                      <label className="cp-row cp-row-tight">
                        <span className="cp-label">刻度</span>
                        <select
                          className="cp-select cp-anchor-select"
                          value={item.level}
                          onChange={(e) => handleUpdateAnchor(idx, { level: Number(e.target.value) })}
                          aria-label={`第 ${idx + 1} 条锚点分数`}
                        >
                          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((lv) => (
                            <option key={lv} value={lv}>
                              {lv} 分{lv === 0 ? "（平静）" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="cp-btn cp-btn-ghost cp-btn-sm"
                        onClick={() => handleRemoveAnchor(idx)}
                      >
                        移除
                      </button>
                    </div>
                    <input
                      type="text"
                      maxLength={40}
                      className="cp-input"
                      value={item.text}
                      onChange={(e) => handleUpdateAnchor(idx, { text: e.target.value })}
                      placeholder="例如：喉咙发紧，忍不住想提高声音（40 字以内）"
                    />
                  </div>
                ))
              )}
            </div>

            {anchorError ? <p className="cp-help cp-copy-danger" role="alert">{anchorError}</p> : null}
            {anchorNotice ? <p className="cp-help cp-copy-success" role="status">{anchorNotice}</p> : null}

            <div className="cp-row">
              {personalAnchors.length < 3 ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-outline cp-btn-sm"
                  onClick={handleAddAnchorRow}
                >
                  + 添加一条锚点
                </button>
              ) : null}
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={handleSaveAnchors}
                disabled={anchorSaving}
              >
                {anchorSaving ? "保存中…" : "保存我的刻度"}
              </button>
            </div>
          </section>
        </aside>
      </div>

      {/* Native SVG Day Curve + Summary + Records List */}
      <section className="cp-card cp-stack" aria-labelledby="day-curve-heading">
        <div className="cp-row-between">
          <div>
            <h2 id="day-curve-heading" className="cp-card-title">
              当日情绪温度变化曲线
            </h2>
            <p className="cp-card-subtitle">点击曲线上的圆点，可查看当时的情绪词与三维度记录。</p>
          </div>
          <label className="cp-row cp-row-tight">
            <span className="cp-label">查看日期</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || formatLocalDateKey())}
              className="cp-input cp-date-input"
            />
          </label>
        </div>

        {/* Summary Stats */}
        <div className="cp-grid-4">
          <div className="cp-stat">
            <span className="cp-stat-label">当日记录次数</span>
            <span className="cp-stat-value">{dayData?.summary?.count ?? 0}</span>
          </div>
          <div className="cp-stat">
            <span className="cp-stat-label">平均强度</span>
            <span className="cp-stat-value">{dayData?.summary?.avg ?? "—"}</span>
          </div>
          <div className="cp-stat">
            <span className="cp-stat-label">最高强度</span>
            <span className="cp-stat-value">{dayData?.summary?.max ?? "—"}</span>
          </div>
          <div className="cp-stat">
            <span className="cp-stat-label">最低强度</span>
            <span className="cp-stat-value">{dayData?.summary?.min ?? "—"}</span>
          </div>
        </div>

        {dayLoading ? (
          <p className="cp-help" aria-live="polite">
            正在读取当日曲线…
          </p>
        ) : dayError ? (
          <div className="cp-banner cp-banner-warn" role="alert">
            <p className="cp-copy-flush">{dayError}</p>
            <div>
              <button
                type="button"
                className="cp-btn cp-btn-secondary cp-btn-sm"
                onClick={() => loadDay(date)}
              >
                重试读取
              </button>
            </div>
          </div>
        ) : points.length === 0 ? (
          <div className="cp-card-soft">
            <p className="cp-help">
              {date} 还没有温度记录。记录第一次后，这里会慢慢连出你这一天的情绪起伏。
            </p>
          </div>
        ) : (
          <div className="cp-stack">
            <div className="cp-chart-box">
              <svg
                className="cp-chart-svg"
                viewBox="0 0 620 220"
                role="img"
                aria-label={`${date} 情绪温度变化折线图，共 ${points.length} 次记录`}
              >
                {/* Horizontal Grid Lines (1, 4, 7, 10) */}
                {[10, 7, 4, 1].map((tick) => {
                  const y = 20 + ((10 - tick) / 9) * 166;
                  return (
                    <g key={tick}>
                      <line
                        x1="40"
                        y1={y}
                        x2="596"
                        y2={y}
                        stroke="var(--cp-line)"
                        strokeDasharray="4 4"
                      />
                      <text x="12" y={y + 4} fontSize="11" fill="var(--cp-muted)">
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {/* Flat Soft Area Fill (no gradient) */}
                {points.length > 1 ? (
                  <polygon
                    fill="var(--cp-soft)"
                    fillOpacity="0.55"
                    points={`${points[0].x},186 ${points.map((p) => `${p.x},${p.y}`).join(" ")} ${points[points.length - 1].x},186`}
                  />
                ) : null}

                {/* Polyline */}
                {points.length > 1 ? (
                  <polyline
                    fill="none"
                    stroke="var(--cp-primary)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={points.map((p) => `${p.x},${p.y}`).join(" ")}
                  />
                ) : null}

                {/* Data Points */}
                {points.map((pt) => {
                  const isSelected = selectedPoint?.record.id === pt.record.id;
                  return (
                    <g
                      key={pt.record.id}
                      className="cp-chart-point"
                      role="button"
                      tabIndex={0}
                      aria-label={`${pt.timeLabel} 强度 ${pt.record.intensity_level} 分`}
                      onClick={() => setSelectedPointId(pt.record.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelectedPointId(pt.record.id);
                        }
                      }}
                    >
                      <circle cx={pt.x} cy={pt.y} r="16" fill="transparent" />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isSelected ? 7 : 5}
                        fill={isSelected ? "var(--cp-primary)" : "var(--cp-surface)"}
                        stroke="var(--cp-primary)"
                        strokeWidth="2.4"
                      />
                      <text
                        x={pt.x}
                        y={206}
                        textAnchor="middle"
                        fontSize="11"
                        fill="var(--cp-muted)"
                      >
                        {pt.timeLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {selectedPoint ? (
              <div className="cp-card-tint cp-stack-xs">
                <div className="cp-row-between">
                  <strong>
                    {selectedPoint.timeLabel} 强度 {selectedPoint.record.intensity_level} / 10
                    {selectedPoint.record.emotion_label ? `（${selectedPoint.record.emotion_label}）` : ""}
                  </strong>
                  <span className="cp-help">
                    {[
                      selectedPoint.record.valence_level != null ? `愉悦 ${selectedPoint.record.valence_level}` : "",
                      selectedPoint.record.arousal_level != null ? `唤起 ${selectedPoint.record.arousal_level}` : "",
                      selectedPoint.record.control_level != null ? `可控 ${selectedPoint.record.control_level}` : "",
                    ]
                      .filter(Boolean)
                      .join("，")}
                  </span>
                </div>
                {selectedPoint.record.brief_text ? (
                  <p className="cp-copy-soft">{selectedPoint.record.brief_text}</p>
                ) : null}
              </div>
            ) : null}

            <div className="cp-timeline">
              {[...(dayData?.items || [])].reverse().map((rec) => (
                <div key={rec.id} className="cp-timeline-item">
                  <div>
                    <strong>
                      强度 {rec.intensity_level} / 10
                      {rec.emotion_label ? `（${rec.emotion_label}）` : ""}
                    </strong>
                    <p className="cp-help cp-meta-offset">
                      {[
                        rec.valence_level != null ? `愉悦 ${rec.valence_level}` : "",
                        rec.arousal_level != null ? `唤起 ${rec.arousal_level}` : "",
                        rec.control_level != null ? `可控 ${rec.control_level}` : "",
                      ]
                        .filter(Boolean)
                        .join("，")}
                    </p>
                    {rec.brief_text ? (
                      <p className="cp-copy-soft cp-meta-offset">{rec.brief_text}</p>
                    ) : null}
                  </div>
                  <span className="cp-help cp-meta-nowrap">{formatClock(rec.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <p className="cp-boundary-note">
        {dayData?.boundary_notice || "情绪温度计只用于自我观察和练习提示，不构成诊断或筛查。"}
      </p>
    </CompanionShell>
  );
}
