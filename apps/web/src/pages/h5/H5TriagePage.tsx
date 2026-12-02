// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 移动端 ≤430px 5 秒 2 步极简分诊页（路由 /h5/triage · W5-02 · DEF-12 / DEF-27）。
// 免登录可用；100% --cp-* CSS 变量，0 原始色值，0 渐变，热区 >= 44px，正文 >= 16px；
// 任意簇 >= 8 分顶部挂免费求助直达行并屏蔽商业出口；自我苛责/失控簇 >= 8 分先弹出 1 句安全确认卡。
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  DEFAULT_TRIAGE_CLUSTERS,
  fetchTriageClusters,
  NON_MEDICAL_DISCLAIMER,
  postPeerResonance,
  trackH5Event,
  type TriageClusterItem,
} from "../../services/domains/h5FlowApi";
import "../../styles/companion.css";

const BREATH_SECONDS = 60;
const BREATH_CYCLE = 10; // 4 秒吸气 + 6 秒呼气
const QUICK_TEMP_MARKS = [0, 3, 5, 8, 10] as const;
const SLIDER_COMMIT_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  " ",
  "Spacebar",
]);

function tempMoodLabel(value: number): string {
  if (value <= 3) return "平稳蓄力";
  if (value <= 7) return "紧绷升温";
  return "临近顶不住 · 优先稳住身体";
}

function resolveInitialClusterId(search: string, clusters: readonly TriageClusterItem[]): string {
  const raw = (new URLSearchParams(search).get("cluster") || "").trim().toLowerCase();
  if (!raw) return "";
  const hit = clusters.find(
    (item) => item.library_cluster.toLowerCase() === raw || item.cluster_id.toLowerCase() === raw,
  );
  return hit ? hit.cluster_id : "";
}

export function H5TriagePage() {
  const location = useLocationState();
  const [clusters, setClusters] = useState<TriageClusterItem[]>(() => [...DEFAULT_TRIAGE_CLUSTERS]);
  const [disclaimer, setDisclaimer] = useState(NON_MEDICAL_DISCLAIMER);
  const [selectedClusterId, setSelectedClusterId] = useState<string>(() =>
    resolveInitialClusterId(location.search, DEFAULT_TRIAGE_CLUSTERS),
  );
  const [temperature, setTemperature] = useState<number>(5);
  const [tempCommitted, setTempCommitted] = useState<boolean>(false);
  const [safetyConfirmOpen, setSafetyConfirmOpen] = useState<boolean>(false);
  const [groundingForced, setGroundingForced] = useState<boolean>(false);

  // 60 秒纯文本呼吸节拍
  const [breathRunning, setBreathRunning] = useState<boolean>(false);
  const [breathLeft, setBreathLeft] = useState<number>(BREATH_SECONDS);

  // 单向“我也是”共鸣 & 完练状态
  const [resonanceBusy, setResonanceBusy] = useState<boolean>(false);
  const [resonanceMessage, setResonanceMessage] = useState<string>("");
  const [practiceDone, setPracticeDone] = useState<boolean>(false);
  const [focusScrollNonce, setFocusScrollNonce] = useState<number>(0);
  const trackedTriageRef = useRef<string>("");
  const safetyConfirmRef = useRef<HTMLElement | null>(null);
  const resultCardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void trackH5Event("landing_view", { target_type: "page", target_id: "h5_triage" });
    let active = true;
    fetchTriageClusters()
      .then((res) => {
        if (!active) return;
        setClusters(res.scene_clusters);
        setDisclaimer(res.non_medical_disclaimer || NON_MEDICAL_DISCLAIMER);
      })
      .catch(() => {
        // 已内置兜底配置，忽略网络异常
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!breathRunning) return;
    const timer = window.setInterval(() => {
      setBreathLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [breathRunning]);

  useEffect(() => {
    if (breathRunning && breathLeft <= 0) {
      setBreathRunning(false);
    }
  }, [breathRunning, breathLeft]);

  useEffect(() => {
    if (focusScrollNonce === 0 || typeof window === "undefined") return;
    const rafId = window.requestAnimationFrame(() => {
      const target = safetyConfirmOpen ? safetyConfirmRef.current : resultCardRef.current;
      if (!target) return;
      const prefersReduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "nearest",
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [focusScrollNonce, safetyConfirmOpen, tempCommitted]);

  const selectedCluster = useMemo(
    () => clusters.find((item) => item.cluster_id === selectedClusterId) || null,
    [clusters, selectedClusterId],
  );

  const isHighTension = tempCommitted && (temperature >= 8 || groundingForced);
  const isSelfBlameHigh = Boolean(selectedCluster && selectedCluster.cluster_id === "CL-07" && temperature >= 8);

  const activeCardId = useMemo(() => {
    if (!selectedCluster) return "";
    if (isHighTension) return selectedCluster.routes_by_temperature["8_to_10_high"].primary_card_id;
    if (temperature <= 3) return selectedCluster.routes_by_temperature["0_to_3_low"].primary_card_id;
    return selectedCluster.routes_by_temperature["4_to_7_mid"].primary_card_id;
  }, [selectedCluster, isHighTension, temperature]);

  const activeSteps = useMemo(() => {
    if (!selectedCluster) return [];
    return isHighTension ? selectedCluster.grounding_steps : selectedCluster.steps;
  }, [selectedCluster, isHighTension]);

  const breathCompleted = !breathRunning && breathLeft === 0;
  const elapsedBreath = BREATH_SECONDS - breathLeft;
  const phaseSec = elapsedBreath % BREATH_CYCLE;
  const isInhale = phaseSec < 4;
  const breathPhaseText = breathRunning
    ? isInhale
      ? `慢慢吸气（${4 - phaseSec} 秒）`
      : `轻轻呼气（${BREATH_CYCLE - phaseSec} 秒）`
    : breathCompleted
      ? "已完成 60 秒呼气，肩膀可以放下来一点"
      : "吸气 4 秒 · 缓慢呼气 6 秒";
  const breathPercent = breathRunning
    ? isInhale
      ? Math.round(((phaseSec + 1) / 4) * 100)
      : Math.round(((BREATH_CYCLE - phaseSec) / 6) * 100)
    : breathCompleted
      ? 100
      : 32;

  function handleSelectCluster(clusterId: string) {
    setSelectedClusterId(clusterId);
    setTempCommitted(false);
    setSafetyConfirmOpen(false);
    setGroundingForced(false);
    setPracticeDone(false);
    setResonanceMessage("");
    setBreathRunning(false);
    setBreathLeft(BREATH_SECONDS);
  }

  function commitTemperature(nextVal: number) {
    if (!selectedCluster) return;
    setTemperature(nextVal);
    setTempCommitted(true);
    setPracticeDone(false);
    const dedupeKey = `${selectedCluster.cluster_id}:${nextVal}`;
    if (trackedTriageRef.current !== dedupeKey) {
      trackedTriageRef.current = dedupeKey;
      void trackH5Event("triage_complete", {
        target_type: "cluster",
        target_id: selectedCluster.cluster_id,
        status: "completed",
      });
    }
    if (selectedCluster.cluster_id === "CL-07" && nextVal >= 8) {
      setSafetyConfirmOpen(true);
      setGroundingForced(true);
    } else {
      setSafetyConfirmOpen(false);
      setGroundingForced(nextVal >= 8);
    }
    setFocusScrollNonce((prev) => prev + 1);
  }

  async function handlePeerResonance() {
    if (!selectedCluster || resonanceBusy) return;
    setResonanceBusy(true);
    try {
      const res = await postPeerResonance(selectedCluster.cluster_id);
      setResonanceMessage(res.message);
    } catch {
      setResonanceMessage("已在本机记下这一刻的共鸣，很多家长也曾经历过同样的时刻。");
    } finally {
      setResonanceBusy(false);
    }
  }

  function handleCompletePractice() {
    setPracticeDone(true);
    setBreathRunning(false);
    void trackH5Event("micro_practice_done", {
      target_type: "card",
      target_id: activeCardId || "grounding",
      status: "completed",
    });
  }

  return (
    <div className="h5-shell">
      <div className="h5-frame">
        <header className="h5-topbar">
          <AppLink className="h5-back-link" to="/">
            ← 返回首页
          </AppLink>
          <span className="h5-brand-pill">心安处 · 此刻</span>
          <AppLink className="h5-risk-link" to="/emergency">
            免费求助
          </AppLink>
        </header>

        {/* 任意簇 >= 8 分：顶部挂载永久免费安全直达条 */}
        {tempCommitted && temperature >= 8 ? (
          <section className="h5-risk-banner" role="region" aria-label="免费安全求助直达">
            <div className="h5-risk-banner-copy">
              <strong>此刻压力已经很高，先把安全放在第一位</strong>
              <p>如果快撑不住或家里出现安全风险，免费官方热线 24 小时可拨打，无需登录。</p>
            </div>
            <AppLink className="h5-risk-btn" to="/emergency">
              打开 12356 / 120 / 110 / 12338
            </AppLink>
          </section>
        ) : null}

        <main id="main-content" className="h5-main">
          <section className="h5-head">
            <p className="h5-kicker">5 秒免登录 · 2 步极简分诊</p>
            <h1 className="h5-title">此刻哪件事最耗神？</h1>
            <p className="h5-sub">不用打字，点选最贴近眼下的画面，再滑一下此刻紧绷分。</p>
          </section>

          {/* Step 01：单选 7 簇白话场景 */}
          <section className="h5-card" aria-labelledby="h5-step1-title">
            <div className="h5-step-head">
              <span className="h5-num">01</span>
              <h2 id="h5-step1-title">先选一个眼下的画面</h2>
            </div>
            <div className="h5-cluster-list" role="radiogroup" aria-label="选择 7 个高频育儿场景">
              {clusters.map((cluster) => {
                const isSelected = cluster.cluster_id === selectedClusterId;
                return (
                  <button
                    key={cluster.cluster_id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`h5-cluster-btn${isSelected ? " is-active" : ""}`}
                    onClick={() => handleSelectCluster(cluster.cluster_id)}
                  >
                    <span className="h5-cluster-label">{cluster.button_label}</span>
                    <span className="h5-cluster-dot" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>

          {/* Step 02：0-10 情绪温度计 */}
          {selectedCluster ? (
            <section className="h5-card" aria-labelledby="h5-step2-title">
              <div className="h5-step-head">
                <span className="h5-num">02</span>
                <h2 id="h5-step2-title">现在胸口或脑子有多紧绷？</h2>
              </div>

              <div className="h5-temp-readout">
                <div className="h5-temp-score">
                  <strong>{temperature}</strong>
                  <span>/ 10 分</span>
                </div>
                <span className={`h5-temp-state${temperature >= 8 ? " is-high" : ""}`}>
                  {tempMoodLabel(temperature)}
                </span>
              </div>

              <div className="h5-slider-wrap">
                <input
                  type="range"
                  className="h5-slider"
                  min={0}
                  max={10}
                  step={1}
                  value={temperature}
                  aria-label="此刻紧绷分，0 很平稳，10 快顶不住"
                  onChange={(event) => setTemperature(Number(event.target.value))}
                  onPointerUp={(event) => commitTemperature(Number(event.currentTarget.value))}
                  onKeyUp={(event) => {
                    if (SLIDER_COMMIT_KEYS.has(event.key)) {
                      commitTemperature(Number(event.currentTarget.value));
                    }
                  }}
                />
                <div className="h5-slider-labels" aria-hidden="true">
                  <span>0 很平稳</span>
                  <span>5 有点紧</span>
                  <span>10 快顶不住</span>
                </div>
              </div>

              <div className="h5-quick-ticks" role="group" aria-label="快捷点选紧绷分">
                {QUICK_TEMP_MARKS.map((mark) => (
                  <button
                    key={mark}
                    type="button"
                    className={`h5-tick-btn${tempCommitted && temperature === mark ? " is-active" : ""}`}
                    onClick={() => commitTemperature(mark)}
                  >
                    {mark} 分
                  </button>
                ))}
              </div>

              {!tempCommitted ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-primary h5-full-btn"
                  onClick={() => commitTemperature(temperature)}
                >
                  生成此刻的 3 分钟微动作
                </button>
              ) : null}
            </section>
          ) : null}

          {/* 高危 1 句安全确认卡（CL-07 且 >= 8 分触发） */}
          {safetyConfirmOpen ? (
            <section
              ref={safetyConfirmRef}
              className="h5-confirm-card"
              role="dialog"
              aria-modal="false"
              aria-labelledby="h5-confirm-title"
            >
              <p className="h5-kicker h5-kicker--risk">安全核查 · 先确认这一句</p>
              <h2 id="h5-confirm-title">这会儿有没有伤害自己、伤害孩子，或家里正在发生危险的念头？</h2>
              <p className="h5-body-copy">
                不管答案是什么，你都不会被评判。如果需要专业人工接住，官方热线全年免费；如果只是扛太久累极了，我们先做 60 秒躯体落地降温。
              </p>
              <div className="h5-confirm-actions">
                <button
                  type="button"
                  className="h5-risk-btn h5-full-btn"
                  onClick={() => navigate("/emergency?subtype=H1_self_harm_parent")}
                >
                  需要安全帮助，打开官方热线
                </button>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary h5-full-btn"
                  onClick={() => {
                    setSafetyConfirmOpen(false);
                    setGroundingForced(true);
                    setFocusScrollNonce((prev) => prev + 1);
                  }}
                >
                  只是累极了，先做 60 秒躯体落地
                </button>
              </div>
            </section>
          ) : null}

          {/* 分诊结果卡：3 分钟微动作或 60 秒躯体落地 */}
          {selectedCluster && tempCommitted && !safetyConfirmOpen ? (
            <article ref={resultCardRef} className="h5-card h5-result-card" aria-live="polite">
              <div className="h5-result-meta">
                <span className="h5-scene-tag">{selectedCluster.button_label}</span>
                <span className="h5-meta-muted">
                  {isHighTension ? "60 秒躯体落地" : "今晚这一张微卡"}
                </span>
              </div>

              <blockquote className="h5-empathy">「{selectedCluster.normalize_line}」</blockquote>

              <div className="h5-result-head">
                <h2>{isHighTension ? selectedCluster.grounding_title : selectedCluster.micro_title}</h2>
                <p>
                  {isHighTension
                    ? "高紧绷时先不讲道理、不处理问题，只让身体先慢下来 60 秒。"
                    : selectedCluster.why_short}
                </p>
              </div>

              {/* 60 秒纯文本呼气节拍器 */}
              <div className="h5-breath-panel">
                <div className="h5-breath-head">
                  <div>
                    <span className="h5-breath-kicker">60 秒呼气节拍</span>
                    <strong className="h5-breath-phase">{breathPhaseText}</strong>
                  </div>
                  <span className="h5-breath-clock">{breathLeft}s</span>
                </div>
                <div className="h5-breath-track" aria-hidden="true">
                  <span className="h5-breath-fill" style={{ width: `${breathPercent}%` }} />
                </div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary h5-full-btn"
                  onClick={() => {
                    if (breathRunning) {
                      setBreathRunning(false);
                    } else {
                      if (breathLeft <= 0) setBreathLeft(BREATH_SECONDS);
                      setBreathRunning(true);
                    }
                  }}
                >
                  {breathRunning
                    ? "暂停呼气节拍"
                    : breathCompleted
                      ? "再跟着呼气 60 秒"
                      : breathLeft < BREATH_SECONDS
                        ? "继续呼气节拍"
                        : "跟着呼气 60 秒"}
                </button>
              </div>

              {/* 3 步动手微动作 */}
              <ol className="h5-steps">
                {activeSteps.map((step, idx) => (
                  <li key={step} className="h5-step-item">
                    <span className="h5-num">{`0${idx + 1}`}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>

              {/* 孩子冷脸退路 */}
              {!isHighTension ? (
                <div className="h5-cold-box">
                  <span className="h5-cold-kicker">孩子没回应、摆冷脸时的退路</span>
                  <p>{selectedCluster.cold_fallback}</p>
                </div>
              ) : null}

              {/* 单向“我也是”同行共鸣 */}
              <div className="h5-resonance-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-outline h5-full-btn"
                  disabled={resonanceBusy}
                  onClick={() => void handlePeerResonance()}
                >
                  {resonanceBusy ? "正在轻记共鸣…" : "我也是 · 给此刻留个静默共鸣"}
                </button>
                {resonanceMessage ? (
                  <p className="h5-resonance-note" role="status">
                    {resonanceMessage}
                  </p>
                ) : null}
              </div>

              {/* 完练主按钮 */}
              {!practiceDone ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-primary h5-full-btn"
                  onClick={handleCompletePractice}
                >
                  {isHighTension ? "我已稳住 60 秒" : "我做完这次 3 分钟微动作了"}
                </button>
              ) : (
                <section className="h5-done-box" aria-live="polite">
                  <h3>这一次，你替自己稳住了几分钟</h3>
                  <p>
                    在微信搜一搜「心安处」进入小程序，每次记录都会累计进你的 3/7 次《个人养育压力模式图谱》，永不清零。
                  </p>
                  <div className="h5-done-actions">
                    {!isHighTension && !isSelfBlameHigh ? (
                      <AppLink className="cp-btn cp-btn-secondary h5-full-btn" to="/h5/checkout">
                        看看《个人养育压力模式图谱》脱敏样张
                      </AppLink>
                    ) : (
                      <AppLink className="h5-risk-btn h5-full-btn" to="/emergency">
                        仍觉得难顶？打开免费官方热线
                      </AppLink>
                    )}
                    <AppLink
                      className="cp-btn cp-btn-ghost h5-full-btn"
                      to={`/companion/library?cluster=${encodeURIComponent(selectedCluster.library_cluster)}`}
                    >
                      顺手读一张同场景科普卡
                    </AppLink>
                  </div>
                </section>
              )}
            </article>
          ) : null}

          <p className="h5-disclaimer">{disclaimer}</p>
        </main>
      </div>
    </div>
  );
}

export default H5TriagePage;
