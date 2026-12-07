// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
// 5 秒分诊页（路由 /h5/triage）：响应式桌面 720px 双列场景 + 移动端单列，免登录可用；
// 100% --cp-* CSS 变量，0 原始色值，0 渐变，热区 >= 44px，正文 >= 16px；
// 选定紧绷分后自动收起 Step 1/2 为单行摘要条；高温 >= 8 分单卡安全确认并屏蔽商业出口；
// 60 秒呼吸引导圆环（4s 吸 / 6s 呼）+ 登录态一键记入今日情绪温度。
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  DEFAULT_TRIAGE_CLUSTERS,
  fetchTriageClusters,
  NON_MEDICAL_DISCLAIMER,
  postPeerResonance,
  trackH5Event,
  type TriageClusterItem,
} from "../../services/domains/h5FlowApi";
import { createEmotionThermometer } from "../../services/domains/parentCompanionApi";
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

const CLUSTER_EMOTION_LABELS: Record<string, string> = {
  "CL-01": "着急",
  "CL-02": "烦躁",
  "CL-03": "烦躁",
  "CL-04": "委屈",
  "CL-05": "担心",
  "CL-06": "疲惫",
  "CL-07": "生气",
};

function tempMoodLabel(value: number): string {
  if (value <= 3) return "平稳蓄力";
  if (value <= 7) return "紧绷升温";
  return "临近顶不住，优先稳住身体";
}

function formatEmpathyLine(raw: string): string {
  return String(raw || "")
    .replace(/很在意他。/g, "很在意孩子。")
    .replace(/到他身上/g, "到孩子身上");
}

function parseColdFallback(raw: string): { title: string; body: string } {
  const cleaned = String(raw || "")
    .trim()
    .replace(/到他身上/g, "到孩子身上")
    .replace(/逼他原谅/g, "逼孩子原谅");
  const match = cleaned.match(/^如果([^：:]+)[：:]\s*(.+)$/);
  if (match) {
    return {
      title: `${match[1]}时的退路`,
      body: match[2],
    };
  }
  return {
    title: "孩子没回应、摆冷脸时的退路",
    body: cleaned,
  };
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
  const authSessionRevision = useSyncExternalStore(
    subscribeAuthSession,
    getAuthSessionRevision,
    getAuthSessionRevision,
  );
  const isLoggedInUser = useMemo(() => Boolean(getToken() && getUser()), [authSessionRevision]);

  const [clusters, setClusters] = useState<TriageClusterItem[]>(() => [...DEFAULT_TRIAGE_CLUSTERS]);
  const [disclaimer, setDisclaimer] = useState(NON_MEDICAL_DISCLAIMER);
  const [selectedClusterId, setSelectedClusterId] = useState<string>(() =>
    resolveInitialClusterId(location.search, DEFAULT_TRIAGE_CLUSTERS),
  );
  const [temperature, setTemperature] = useState<number>(5);
  const [tempCommitted, setTempCommitted] = useState<boolean>(false);
  const [editingInput, setEditingInput] = useState<boolean>(false);
  const [safetyConfirmOpen, setSafetyConfirmOpen] = useState<boolean>(false);
  const [groundingForced, setGroundingForced] = useState<boolean>(false);

  // 60 秒呼吸引导圆环（4 秒吸气 / 6 秒呼气）
  const [breathRunning, setBreathRunning] = useState<boolean>(false);
  const [breathLeft, setBreathLeft] = useState<number>(BREATH_SECONDS);

  // 单向“我也是”共鸣、完练状态与一键记入情绪温度
  const [resonanceBusy, setResonanceBusy] = useState<boolean>(false);
  const [resonanceMessage, setResonanceMessage] = useState<string>("");
  const [practiceDone, setPracticeDone] = useState<boolean>(false);
  const [thermoBusy, setThermoBusy] = useState<boolean>(false);
  const [thermoSaved, setThermoSaved] = useState<boolean>(false);
  const [thermoError, setThermoError] = useState<string>("");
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

  const isFormCollapsed = Boolean(selectedCluster && tempCommitted && !editingInput);
  const isHighTension = tempCommitted && (temperature >= 8 || groundingForced);
  const isSelfBlameHigh = Boolean(selectedCluster && selectedCluster.cluster_id === "CL-07" && temperature >= 8);
  const sceneEmotionLabel = selectedCluster
    ? CLUSTER_EMOTION_LABELS[selectedCluster.cluster_id] || "紧绷"
    : "紧绷";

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

  const coldFallback = useMemo(
    () => (selectedCluster ? parseColdFallback(selectedCluster.cold_fallback) : null),
    [selectedCluster],
  );

  const breathCompleted = !breathRunning && breathLeft === 0;
  const elapsedBreath = BREATH_SECONDS - breathLeft;
  const phaseSec = elapsedBreath % BREATH_CYCLE;
  const isInhale = phaseSec < 4;
  const phaseRemain = isInhale ? 4 - phaseSec : BREATH_CYCLE - phaseSec;
  const breathOrbStateClass = breathRunning
    ? isInhale
      ? " is-inhale"
      : " is-exhale"
    : breathCompleted
      ? " is-done"
      : "";
  const breathOrbCaption = breathRunning
    ? isInhale
      ? "慢慢吸气"
      : "缓慢呼气"
    : breathCompleted
      ? "已完成"
      : "4 秒吸 / 6 秒呼";
  const breathOrbDigit = breathRunning ? `${phaseRemain}s` : `${breathLeft}s`;
  const breathPhaseText = breathRunning
    ? isInhale
      ? `跟着圆环慢慢吸气（${phaseRemain} 秒）`
      : `跟着圆环轻轻呼气（${phaseRemain} 秒）`
    : breathCompleted
      ? "已完成 60 秒呼气，肩膀可以放下来一点"
      : "吸气 4 秒，缓慢呼气 6 秒";

  function handleSelectCluster(clusterId: string) {
    setSelectedClusterId(clusterId);
    setTempCommitted(false);
    setEditingInput(false);
    setSafetyConfirmOpen(false);
    setGroundingForced(false);
    setPracticeDone(false);
    setResonanceMessage("");
    setThermoSaved(false);
    setThermoError("");
    setBreathRunning(false);
    setBreathLeft(BREATH_SECONDS);
  }

  function commitTemperature(nextVal: number) {
    if (!selectedCluster) return;
    setTemperature(nextVal);
    setTempCommitted(true);
    setEditingInput(false);
    setPracticeDone(false);
    setThermoSaved(false);
    setThermoError("");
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

  function handleReopenForm() {
    setEditingInput(true);
    setSafetyConfirmOpen(false);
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

  async function handleSaveToThermometer() {
    if (!selectedCluster || !isLoggedInUser || thermoBusy || thermoSaved) return;
    setThermoBusy(true);
    setThermoError("");
    try {
      await createEmotionThermometer({
        intensity_level: temperature,
        emotion_label: sceneEmotionLabel,
        brief_text: `5 秒分诊：${selectedCluster.button_label}（完成${isHighTension ? "60 秒躯体落地" : "3 分钟微动作"}）`,
        scene_cluster: selectedCluster.cluster_id,
      });
      setThermoSaved(true);
    } catch {
      setThermoError("暂时没能记入今日情绪温度，可稍后重试或直接前往情绪温度计记录。");
    } finally {
      setThermoBusy(false);
    }
  }

  return (
    <div className="h5-shell">
      <div className="h5-frame">
        <header className="h5-topbar">
          <AppLink className="h5-back-link" to="/">
            ← 返回首页
          </AppLink>
          <span className="h5-brand-pill">心安处</span>
          <AppLink className="h5-risk-link" to="/emergency">
            紧急求助
          </AppLink>
        </header>

        {/* 高紧绷 >= 8 分且未弹出安全确认卡时：单条温和安全直达带，避免双红警报夹击 */}
        {tempCommitted && temperature >= 8 && !safetyConfirmOpen ? (
          <section className="h5-risk-banner" role="region" aria-label="紧急安全求助直达">
            <div className="h5-risk-banner-copy">
              <strong>此刻压力已经很高，先把安全放在第一位</strong>
              <p>如果快撑不住或家里出现安全风险，官方求助热线 24 小时可拨打，无需登录。</p>
            </div>
            <AppLink className="h5-risk-btn" to="/emergency">
              打开 12356 / 120 / 110 / 12338
            </AppLink>
          </section>
        ) : null}

        <main id="main-content" className="h5-main">
          {!isFormCollapsed ? (
            <>
              <section className="h5-head">
                <h1 className="h5-title">此刻哪件事最耗神？</h1>
                <p className="h5-sub">不用打字，先选眼下的画面，再滑出紧绷分。</p>
              </section>

              {/* Step 1：单选高频育儿画面 */}
              <section className="h5-card" aria-labelledby="h5-step1-title">
                <div className="h5-step-head">
                  <h2 id="h5-step1-title">先选一个眼下的画面</h2>
                </div>
                <div className="h5-cluster-list" role="radiogroup" aria-label="选择眼下最贴近的育儿画面">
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

              {/* Step 2：0-10 情绪温度计 */}
              {selectedCluster ? (
                <section className="h5-card" aria-labelledby="h5-step2-title">
                  <div className="h5-step-head">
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

                  <button
                    type="button"
                    className="cp-btn cp-btn-primary h5-full-btn"
                    onClick={() => commitTemperature(temperature)}
                  >
                    生成此刻的 3 分钟微动作
                  </button>
                </section>
              ) : null}
            </>
          ) : selectedCluster ? (
            /* 完成后收起 Step 1 & Step 2 为单行摘要条，核心内容一屏居中 */
            <div className="h5-summary-bar" role="region" aria-label="当前分诊选择">
              <div className="h5-summary-text">
                <span className="h5-summary-scene">当前画面：{selectedCluster.button_label}</span>
                <span className={`h5-summary-score${temperature >= 8 ? " is-high" : ""}`}>
                  紧绷 {temperature}/10
                </span>
              </div>
              <button type="button" className="h5-summary-reset" onClick={handleReopenForm}>
                重选
              </button>
            </div>
          ) : null}

          {/* 高危 1 句安全确认卡（CL-07 且 >= 8 分触发；单卡占屏，避免双红警报夹击） */}
          {safetyConfirmOpen ? (
            <section
              ref={safetyConfirmRef}
              className="h5-confirm-card"
              role="dialog"
              aria-modal="false"
              aria-labelledby="h5-confirm-title"
            >
              <span className="h5-confirm-tag">安全确认</span>
              <h1 id="h5-confirm-title" className="h5-confirm-title">
                这会儿有没有伤害自己、伤害孩子，或家里正在发生危险的念头？
              </h1>
              <p className="h5-body-copy">
                不管答案是什么，你都不会被评判。如果需要专业人工接住，国家官方求助热线（12356 / 120 / 110 / 12338）24 小时可拨打，无需登录；如果只是扛太久累极了，我们先做 60 秒躯体落地降温。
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
          {selectedCluster && tempCommitted && !safetyConfirmOpen && !editingInput ? (
            <article ref={resultCardRef} className="h5-card h5-result-card" aria-live="polite">
              <div className="h5-result-meta">
                <span className="h5-scene-tag">{selectedCluster.button_label}</span>
                <span className="h5-meta-muted">
                  {isHighTension ? "60 秒躯体落地" : "今晚这一张微卡"}
                </span>
              </div>

              <blockquote className="h5-empathy">
                「{formatEmpathyLine(selectedCluster.normalize_line)}」
              </blockquote>

              <div className="h5-result-head">
                <h1 className="h5-result-title">
                  {isHighTension ? selectedCluster.grounding_title : selectedCluster.micro_title}
                </h1>
                <p>
                  {isHighTension
                    ? "高紧绷时先不讲道理、不处理问题，只让身体先慢下来 60 秒。"
                    : selectedCluster.why_short}
                </p>
              </div>

              {/* 60 秒柔和青瓷呼吸引导圆环（4s 吸 / 6s 呼，无嵌套套娃边框） */}
              <div className="h5-breath-panel">
                <div className="h5-breath-orb-wrap" aria-hidden="true">
                  <div className={`h5-breath-orb${breathOrbStateClass}`}>
                    <span className="h5-breath-orb-digit">{breathOrbDigit}</span>
                    <span className="h5-breath-orb-label">{breathOrbCaption}</span>
                  </div>
                </div>
                <div className="h5-breath-controls">
                  <div className="h5-breath-head">
                    <strong className="h5-breath-phase">{breathPhaseText}</strong>
                    <span className="h5-breath-clock">剩余 {breathLeft} 秒</span>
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
              </div>

              {/* 3 步动手微动作（去除 01/02/03 模板编号，改自然青瓷序点） */}
              <ol className="h5-steps">
                {activeSteps.map((step) => (
                  <li key={step} className="h5-step-item">
                    <span className="h5-step-dot" aria-hidden="true" />
                    <span>{step}</span>
                  </li>
                ))}
              </ol>

              {/* 孩子冷脸退路（去嵌套边框、去标题与正文首句复读） */}
              {!isHighTension && coldFallback ? (
                <div className="h5-cold-box">
                  <span className="h5-cold-kicker">{coldFallback.title}</span>
                  <p>{coldFallback.body}</p>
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
                  {resonanceBusy ? "正在轻记共鸣…" : "我也是，给此刻留个静默共鸣"}
                </button>
                {resonanceMessage ? (
                  <p className="h5-resonance-note" role="status">
                    {resonanceMessage}
                  </p>
                ) : null}
              </div>

              {/* 完练主按钮 & 完练收口 */}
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
                  <h2>这一次，你替自己稳住了几分钟</h2>
                  <p>
                    你的每次记录在网页与小程序互通，累计 3 次即可点亮初版《个人养育压力模式图谱》，7 次生成深化版。
                  </p>

                  {isLoggedInUser ? (
                    thermoSaved ? (
                      <div className="h5-thermo-receipt" role="status">
                        <span>
                          已记入今日情绪温度（{temperature} 分，{sceneEmotionLabel}）。
                        </span>
                        <AppLink className="h5-inline-link" to="/companion/thermometer">
                          前往情绪温度计查看趋势
                        </AppLink>
                      </div>
                    ) : (
                      <div className="h5-thermo-action">
                        <button
                          type="button"
                          className="cp-btn cp-btn-primary h5-full-btn"
                          disabled={thermoBusy}
                          onClick={() => void handleSaveToThermometer()}
                        >
                          {thermoBusy ? "正在记入今日情绪温度…" : "记入今日情绪温度"}
                        </button>
                        {thermoError ? (
                          <p className="h5-error-note" role="alert">
                            {thermoError}{" "}
                            <AppLink className="h5-inline-link" to="/companion/thermometer">
                              前往情绪温度计
                            </AppLink>
                          </p>
                        ) : null}
                      </div>
                    )
                  ) : (
                    <AppLink
                      className="cp-btn cp-btn-outline h5-full-btn"
                      to="/login?next=%2Fcompanion%2Fthermometer"
                    >
                      登录后可一键记入今日情绪温度
                    </AppLink>
                  )}

                  <div className="h5-done-actions">
                    {!isHighTension && !isSelfBlameHigh ? (
                      <AppLink className="cp-btn cp-btn-secondary h5-full-btn" to="/h5/checkout">
                        看看《个人养育压力模式图谱》示例样张
                      </AppLink>
                    ) : (
                      <AppLink className="h5-risk-btn h5-full-btn" to="/emergency">
                        仍觉得难顶？打开官方求助热线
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
