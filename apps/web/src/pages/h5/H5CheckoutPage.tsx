// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 脱敏模式图谱样张与微信 JSAPI 收银骨架页（路由 /h5/checkout，Stage 13 · W13-10）：
// 响应式桌面 720px 编辑部版式 + 移动端自适应；可轻点展开的五维说明 + 真实练习卡直达 + 已登录 3/7 次进度承接；
// 保持 5 依赖白名单完全兼容 test_web_p1_security.cjs；高危熔断立即隐藏购买区；COMMERCE_ENABLED=0 零 404 且严禁露出扣款或 mock 解锁。
import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppLink, navigate, useLocationState } from "../../router";
import {
  getAuthSessionRevision,
  getToken,
  getUser,
  subscribeAuthSession,
} from "../../services/authState";
import {
  consumeAndVerifyWechatOAuthState,
  createH5Order,
  fetchH5Skus,
  formatYuan,
  isSkuPurchasable,
  NON_MEDICAL_DISCLAIMER,
  trackH5Event,
  wechatH5Login,
  type H5SkuItem,
  type H5SkusResponse,
  type WechatJsapiPayParams,
} from "../../services/domains/h5FlowApi";
import { createIdempotencyKey, DomainApiError } from "../../services/domains/httpClient";
import "../../styles/companion.css";

interface WeixinBridgeLike {
  invoke: (
    apiName: string,
    params: WechatJsapiPayParams,
    callback: (res: { err_msg?: string }) => void,
  ) => void;
}

const SAMPLE_DRAIN_WINDOWS = [
  {
    rank: "01",
    window: "晚 20:00–21:30",
    scene: "作业收尾与睡前手机交接",
    avgScore: "7.4",
    bandStartPct: 76,
    bandWidthPct: 16,
  },
  {
    rank: "02",
    window: "早 07:10–07:50",
    scene: "起床洗漱与出门时间催促",
    avgScore: "6.6",
    bandStartPct: 16,
    bandWidthPct: 12,
  },
] as const;

const RHYTHM_TICKS = ["06:00", "12:00", "18:00", "24:00"] as const;

const SAMPLE_FIVE_FACTORS = [
  {
    id: "LF-A",
    label: "高标准苛责与评价压力",
    pct: 78,
    tone: "warm",
    insight: "识别高标准与自我价值绑定的分界，区分具体小事与公开评价羞耻，减少睡前反复自责与过度检查。",
  },
  {
    id: "LF-B",
    label: "催促控制与节律拉扯",
    pct: 72,
    tone: "primary",
    insight: "看清紧迫时间点下由反复催促引发的逆反僵局，以外化清单与有限选项替代贴身盯控。",
  },
  {
    id: "LF-C",
    label: "情绪压抑与冲动爆发",
    pct: 64,
    tone: "primary",
    insight: "识别“硬憋委屈 → 琐事引爆 → 事后反刍”的三轨环路，用躯体先降温替代自动提高音量。",
  },
  {
    id: "LF-D",
    label: "精力透支与分工负荷",
    pct: 56,
    tone: "muted",
    insight: "区分“我不够好”与“现实精力真的超载”，先砍掉一件低后果小事并做具体时段交接。",
  },
  {
    id: "LF-E",
    label: "冲突冷战与修复空间",
    pct: 44,
    tone: "muted",
    insight: "帮彼此把焦点从翻旧账切回短而稳的事后修复，给双方留下不下不来台的台阶。",
  },
] as const;

const SAMPLE_COOLING_CARDS = [
  {
    rank: "01",
    cardId: "three_second_pause",
    title: "三秒停顿，把催促缩成第一步",
    drop: "均降 2.8 分",
    note: "在晚间作业摩擦前使用，减少对立升温。",
  },
  {
    rank: "02",
    cardId: "bedtime_15min_preview",
    title: "睡前 15 分钟温和预告与客厅停机",
    drop: "均降 2.2 分",
    note: "替代突然夺机，睡前情绪更平稳。",
  },
] as const;

const SAMPLE_MICRO_ROUTE = [
  {
    step: "01",
    title: "第 1 周：先减掉晚间最耗电的一格",
    detail: "晚 8 点前留一次 10 分钟起点选项，作业中途不贴身盯梢。",
  },
  {
    step: "02",
    title: "第 2 周：给自己松开一项低后果小事",
    detail: "每周选一件留一点小瑕疵也无妨的家务，在睡前替自己调低耳边苛责音量。",
  },
] as const;

function resolveWeixinBridge(): WeixinBridgeLike | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { WeixinJSBridge?: WeixinBridgeLike }).WeixinJSBridge;
  return candidate && typeof candidate.invoke === "function" ? candidate : null;
}

export function H5CheckoutPage() {
  const location = useLocationState();
  const authSessionRevision = useSyncExternalStore(
    subscribeAuthSession,
    getAuthSessionRevision,
    getAuthSessionRevision,
  );
  const authUser = useMemo(() => getUser(), [authSessionRevision]);
  const authUserId = authUser?.id || "";
  const [oauthMessage, setOauthMessage] = useState("");
  const [retrySeq, setRetrySeq] = useState(0);
  const [skusLoading, setSkusLoading] = useState(true);
  const [skusData, setSkusData] = useState<H5SkusResponse>({
    enabled: false,
    items: [],
    commerce_suppression: { suppressed: false },
  });
  const [selectedSkuId, setSelectedSkuId] = useState("");
  const [expandedFactorId, setExpandedFactorId] = useState<string>("");
  const [payBusy, setPayBusy] = useState(false);
  const [payNotice, setPayNotice] = useState("");
  const [payError, setPayError] = useState("");

  useEffect(() => {
    void trackH5Event("sample_report_view", { target_type: "page", target_id: "h5_checkout" });
  }, []);

  useEffect(() => {
    if (!authUserId) {
      setSkusData((prev) =>
        prev.requires_login && !prev.enabled && prev.items.length === 0 && !prev.commerce_suppression?.suppressed
          ? prev
          : {
              enabled: false,
              items: [],
              commerce_suppression: { suppressed: false },
              requires_login: true,
            },
      );
      setSelectedSkuId("");
    }
  }, [authUserId]);

  // 监听微信服务号 OAuth2 回调 ?code= 同步 UnionID 会话并加载 SKU
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(location.search);
    const oauthCode = (params.get("code") || "").trim();
    const oauthState = params.get("state");

    async function hydrate() {
      setSkusLoading(true);
      if (oauthCode) {
        try {
          if (!consumeAndVerifyWechatOAuthState(oauthState)) {
            setOauthMessage("登录链接已失效或来源异常，请重新发起授权");
          } else {
            await wechatH5Login(oauthCode);
            if (!active) return;
            setOauthMessage("已同步微信服务号账号，与小程序记录互通。");
          }
        } catch (error) {
          if (!active) return;
          setOauthMessage(
            error instanceof DomainApiError
              ? error.message
              : "微信授权凭证已过期或服务未开启，可先浏览示例样张与 5 秒分诊。",
          );
        } finally {
          if (active) {
            params.delete("code");
            params.delete("state");
            const search = params.toString();
            navigate(
              "/h5/checkout" + (search ? "?" + search : ""),
              { replace: true, preserveScroll: true },
            );
          }
        }
      }

      if (!getToken()) {
        if (!active) return;
        setSkusData({
          enabled: false,
          items: [],
          commerce_suppression: { suppressed: false },
          requires_login: true,
          offline_fallback: false,
        });
        setSelectedSkuId("");
        setSkusLoading(false);
        return;
      }

      try {
        const skuRes = await fetchH5Skus();
        if (!active) return;
        setSkusData(skuRes);
        const purchasable = skuRes.items.filter(isSkuPurchasable);
        setSelectedSkuId(
          purchasable.length > 0 ? purchasable[0].sku_id || purchasable[0].id || "" : "",
        );
      } catch {
        if (!active) return;
        setSkusData({
          enabled: false,
          items: [],
          commerce_suppression: { suppressed: false },
          requires_login: false,
          offline_fallback: true,
        });
        setSelectedSkuId("");
      } finally {
        if (active) {
          setSkusLoading(false);
        }
      }
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, [location.search, retrySeq]);

  const isSuppressed = Boolean(skusData.commerce_suppression?.suppressed);
  const patternProgress = skusData.pattern_progress || null;
  const progressCount = patternProgress?.record_count ?? 0;
  const initialThreshold = patternProgress?.initial_threshold || 3;
  const deepenedThreshold = patternProgress?.deepened_threshold || 7;
  const progressPct = Math.min(100, Math.round((progressCount / Math.max(1, deepenedThreshold)) * 100));
  const purchasableSkus = useMemo<H5SkuItem[]>(
    () => (isSuppressed ? [] : skusData.items.filter(isSkuPurchasable)),
    [skusData.items, isSuppressed],
  );
  const paymentReadyFlag = (skusData as H5SkusResponse & { payment_ready?: boolean }).payment_ready;
  const availabilityMode: "purchasable" | "requires_login" | "load_failed" | "free_open" = useMemo(() => {
    if (purchasableSkus.length > 0) return "purchasable";
    if (!authUser || skusData.requires_login) return "requires_login";
    if (skusData.offline_fallback) return "load_failed";
    if (paymentReadyFlag === false || !skusData.enabled) return "free_open";
    return "free_open";
  }, [purchasableSkus.length, authUser, skusData.requires_login, skusData.offline_fallback, skusData.enabled, paymentReadyFlag]);
  const selectedSku = useMemo(
    () =>
      purchasableSkus.find((item) => (item.sku_id || item.id) === selectedSkuId) ||
      purchasableSkus[0] ||
      null,
    [purchasableSkus, selectedSkuId],
  );

  async function handleStartPayment() {
    if (!selectedSku || payBusy || isSuppressed) return;
    const skuKey = selectedSku.sku_id || selectedSku.id || "";
    if (!skuKey) return;
    if (!authUser) {
      navigate("/login?next=%2Fh5%2Fcheckout");
      return;
    }

    setPayBusy(true);
    setPayError("");
    setPayNotice("");
    try {
      const idempotencyKey = createIdempotencyKey("h5-jsapi");
      const orderRes = await createH5Order(skuKey, idempotencyKey);
      const orderId = orderRes.order?.id || skuKey;
      void trackH5Event("order_created", {
        target_type: "order",
        target_id: orderId,
        status: "success",
      });

      const payParams = orderRes.pay_params || orderRes.jsapi_params;
      const bridge = resolveWeixinBridge();
      if (bridge && payParams && payParams.package) {
        bridge.invoke("getBrandWCPayRequest", payParams, (res) => {
          const msg = String(res?.err_msg || "");
          if (msg === "get_brand_wcpay_request:ok") {
            void trackH5Event("order_paid", {
              target_type: "order",
              target_id: orderId,
              status: "completed",
            });
            setPayNotice("已完成开启，网页与小程序互通，可在个人档案页随时查看你的永久快照。");
          } else if (msg.includes("cancel")) {
            setPayNotice("已取消本次操作，日常分诊与急救卡仍可随时使用。");
          } else {
            setPayError("微信支付未能完成，请稍后重试；重复点击不会重复扣款。");
          }
          setPayBusy(false);
        });
        return;
      }

      setPayNotice("订单已创建。请在微信内打开本页以唤起微信安全收银台完成确认。");
      setPayBusy(false);
    } catch (error) {
      setPayError(
        error instanceof DomainApiError
          ? error.message
          : "当前暂时未能发起订单，请稍后重试或继续使用 5 秒分诊。",
      );
      setPayBusy(false);
    }
  }

  return (
    <div className="h5-shell h5-shell--checkout">
      <div className="h5-frame">
        <header className="h5-topbar">
          <AppLink className="h5-back-link" to="/h5/triage">
            ← 返回分诊
          </AppLink>
          <span className="h5-brand-pill">模式图谱样张</span>
          <AppLink className="h5-risk-link" to="/emergency">
            紧急求助
          </AppLink>
        </header>

        <main id="main-content" className="h5-main">
          {oauthMessage ? (
            <p className="h5-status-note" role="status">
              {oauthMessage}
            </p>
          ) : null}

          {/* 高危/冷却期熔断：隐藏全部购买与收费区，优先呈现免费支持 */}
          {isSuppressed ? (
            <section className="h5-risk-banner" role="region" aria-label="安全优先保护提示">
              <div className="h5-risk-banner-copy">
                <strong>此刻先照顾安全，不展示任何付费内容</strong>
                <p>
                  系统检测到你近期处于高紧绷或安全冷却期，已自动静默屏蔽购买入口。日常记录、60 秒降温与紧急求助热线均可直接使用。
                </p>
              </div>
              <AppLink className="h5-risk-btn" to="/emergency">
                打开官方求助热线
              </AppLink>
            </section>
          ) : null}

          {/* 样张页眉 */}
          <section className="h5-head">
            <h1 className="h5-title">个人养育压力模式图谱</h1>
            <p className="h5-sub">近 14 天示例样张，网页与小程序互通累计 3 次点亮初版、7 次生成深化版。</p>
          </section>

          {/* 已登录用户的真实 3/7 次图谱进度条（高危熔断态隐藏） */}
          {authUser && !isSuppressed && patternProgress ? (
            <section className="h5-card h5-progress-card" aria-label="我的模式图谱累计进度">
              <div className="h5-progress-top">
                <div className="h5-progress-copy">
                  <strong className="h5-progress-title">我的近 30 天记录进度</strong>
                  <p className="h5-meta-muted">
                    {progressCount >= deepenedThreshold
                      ? "已达到深化版图谱门槛，可前往变化与复盘查看你的个人规律。"
                      : progressCount >= initialThreshold
                        ? `已点亮初版门槛，再记 ${deepenedThreshold - progressCount} 次可生成深化版。`
                        : `再记 ${initialThreshold - progressCount} 次（温度计、日记或 5 秒分诊均可累计）即可点亮初版。`}
                  </p>
                </div>
                <span className="h5-progress-fraction cp-tabular-nums">
                  {progressCount} / {deepenedThreshold} 次
                </span>
              </div>
              <div className="h5-scale-track h5-progress-track" aria-hidden="true">
                <span
                  className="h5-scale-fill h5-bar-fill--primary"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="h5-progress-foot">
                <span className="h5-progress-milestone">
                  {progressCount >= initialThreshold ? "已达初版（3 次）" : "初版门槛 3 次"}
                </span>
                <AppLink
                  className="h5-inline-link"
                  to={progressCount >= initialThreshold ? "/companion/growth?tab=deep" : "/h5/triage"}
                >
                  {progressCount >= initialThreshold ? "去模式图谱查看 →" : "去记 1 次 5 秒分诊 →"}
                </AppLink>
              </div>
            </section>
          ) : null}

          {/* ==================== Swiss Editorial / Oura Monograph 脱敏样张 ==================== */}
          <article className="h5-report-card" aria-label="个人养育压力模式图谱脱敏样张">
            <div className="h5-report-head">
              <div>
                <h2>压力节律与缓冲线索</h2>
              </div>
              <span className="h5-report-count">示例（7 次记录）</span>
            </div>

            {/* 高频耗电时段（时间节律带 + 大字号紧绷数值锚点） */}
            <section className="h5-report-block" aria-labelledby="h5-mod-01">
              <h3 id="h5-mod-01" className="h5-mod-heading">高频耗电时段</h3>
              <div className="h5-rhythm-band" aria-hidden="true">
                <div className="h5-rhythm-track">
                  {SAMPLE_DRAIN_WINDOWS.map((item) => (
                    <span
                      key={item.rank}
                      className="h5-rhythm-peak"
                      style={{ left: `${item.bandStartPct}%`, width: `${item.bandWidthPct}%` }}
                    />
                  ))}
                </div>
                <div className="h5-rhythm-ticks">
                  {RHYTHM_TICKS.map((tick) => (
                    <span key={tick}>{tick}</span>
                  ))}
                </div>
              </div>
              <div className="h5-window-list">
                {SAMPLE_DRAIN_WINDOWS.map((item) => (
                  <div key={item.rank} className="h5-window-row">
                    <div className="h5-window-copy">
                      <strong>{item.window}</strong>
                      <p className="h5-window-scene">{item.scene}</p>
                    </div>
                    <div className="h5-window-metric" aria-label={`平均紧绷 ${item.avgScore} 分`}>
                      <span className="h5-metric-val">{item.avgScore}</span>
                      <span className="h5-metric-unit">/ 10</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 五维养育压力结构（细刻比例标尺，轻点展开单句白话解释） */}
            <section className="h5-report-block" aria-labelledby="h5-mod-02">
              <div className="h5-mod-head-row">
                <h3 id="h5-mod-02" className="h5-mod-heading">五维养育压力结构</h3>
                <span className="h5-mod-hint">点任一维度可看说明</span>
              </div>
              <div className="h5-factor-grid">
                {SAMPLE_FIVE_FACTORS.map((factor) => {
                  const isExpanded = expandedFactorId === factor.id;
                  return (
                    <div key={factor.id} className="h5-factor-item">
                      <button
                        type="button"
                        className={`h5-factor-btn${isExpanded ? " is-expanded" : ""}`}
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedFactorId(isExpanded ? "" : factor.id)}
                      >
                        <div className="h5-factor-top">
                          <span>{factor.label}</span>
                          <strong className="h5-factor-pct">{factor.pct}%</strong>
                        </div>
                        <div className="h5-scale-track" aria-hidden="true">
                          <span
                            className={`h5-scale-fill h5-bar-fill--${factor.tone}`}
                            style={{ width: `${factor.pct}%` }}
                          />
                        </div>
                      </button>
                      {isExpanded ? (
                        <p className="h5-factor-insight">{factor.insight}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 实测最有效降温微卡（可直达真实练习卡试练） */}
            <section className="h5-report-block" aria-labelledby="h5-mod-03">
              <h3 id="h5-mod-03" className="h5-mod-heading">实测最有效降温微卡</h3>
              <div className="h5-cool-list">
                {SAMPLE_COOLING_CARDS.map((card) => (
                  <AppLink
                    key={card.rank}
                    className="h5-cool-row h5-cool-row--link"
                    to={`/companion/training?card_id=${encodeURIComponent(card.cardId)}`}
                  >
                    <div className="h5-cool-copy">
                      <div className="h5-cool-top">
                        <strong>{card.title}</strong>
                        <span className="h5-cool-drop">{card.drop}</span>
                      </div>
                      <div className="h5-cool-foot">
                        <p>{card.note}</p>
                        <span className="h5-cool-go">去练这张卡 →</span>
                      </div>
                    </div>
                  </AppLink>
                ))}
              </div>
            </section>

            {/* 未来 2 周极轻微调建议 */}
            <section className="h5-report-block" aria-labelledby="h5-mod-04">
              <h3 id="h5-mod-04" className="h5-mod-heading">未来 2 周极轻微调</h3>
              <ol className="h5-route-list">
                {SAMPLE_MICRO_ROUTE.map((item) => (
                  <li key={item.step} className="h5-route-row">
                    <strong>{item.title}</strong>
                    <p>{item.detail}</p>
                  </li>
                ))}
              </ol>
            </section>
          </article>

          {/* 自然使用指南 + 安全边界 + 单行静默开放状态（COMMERCE_ENABLED=0 锁定态无购买扣款入口） */}
          <section className="h5-card h5-guide-card" aria-labelledby="h5-fit-title">
            <h2 id="h5-fit-title" className="h5-fit-title">
              这份图谱怎么帮你
            </h2>
            <p className="h5-guide-lead">
              做过几次 3 分钟微动作后，网页与小程序互通累计 3 次即可点亮初版图谱、累计 7 次生成深化版，帮你看清哪些时段最耗神、哪几招最容易稳住局面。
            </p>
            <div className="h5-fit-group h5-fit-group--boundary">
              <span className="h5-fit-label h5-fit-label--risk">如果你此刻正面临紧急情况</span>
              <p>
                若处于急性情绪危机、出现自伤或家庭暴力风险，或需要正规医院精神心理科的临床诊断与药物治疗，请优先前往正规医院门诊，或直接打开{" "}
                <AppLink className="lp-inline-link" to="/emergency">
                  紧急求助（12356 / 120 / 110 / 全国妇联妇女维权公益服务热线 12338）
                </AppLink>
                。
              </p>
            </div>
            {!isSuppressed && !skusLoading && purchasableSkus.length === 0 ? (
              <div className="h5-availability-box" role="status">
                {availabilityMode === "requires_login" ? (
                  <>
                    <p className="h5-availability-line">
                      <strong>尚未登录：</strong>
                      登录后可同步网页与小程序记录进度，并直接查看你的个人模式图谱与当前开放状态。本页为脱敏样张，不会产生任何扣款。
                    </p>
                    <div className="h5-availability-actions">
                      <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/login?next=%2Fh5%2Fcheckout">
                        去登录查看我的图谱
                      </AppLink>
                      <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/h5/triage">
                        先做 5 秒快速分诊
                      </AppLink>
                    </div>
                  </>
                ) : availabilityMode === "load_failed" ? (
                  <>
                    <p className="h5-availability-line">
                      <strong>状态暂时未能加载：</strong>
                      当前未能获取最新开放状态与记录进度（可能因网络波动或服务暂不可达），本页不会产生任何扣款。
                    </p>
                    <div className="h5-availability-actions">
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                        onClick={() => setRetrySeq((n) => n + 1)}
                      >
                        重新加载状态
                      </button>
                      <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/companion/growth?tab=deep">
                        直接打开我的模式图谱
                      </AppLink>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="h5-availability-line">
                      <strong>当前免费开放使用，不收费：</strong>
                      7 天基础模式图谱、5 秒分诊、60 秒降温、科普精读与松动完美工坊均可直接使用；当前未开启付费，本页不会产生任何扣款。
                    </p>
                    <div className="h5-availability-actions">
                      <AppLink className="cp-btn cp-btn-secondary cp-btn-sm" to="/companion/growth?tab=deep">
                        打开我的模式图谱 →
                      </AppLink>
                      <AppLink className="cp-btn cp-btn-ghost cp-btn-sm" to="/h5/triage">
                        去做 5 秒快速分诊
                      </AppLink>
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </section>

          {/* 仅当后台明确开启在售且未处于安全熔断时展示可选陪伴方案 */}
          {!isSuppressed && skusLoading ? (
            <p className="h5-availability-loading" aria-live="polite">
              正在确认当前开放方案，请稍候…
            </p>
          ) : !isSuppressed && purchasableSkus.length > 0 && selectedSku ? (
            <section className="h5-card h5-sku-card" aria-label="可选陪伴方案">
              <span className="h5-kicker">透明单次方案，已购快照永久可读</span>
              <div className="h5-sku-list">
                {purchasableSkus.map((sku) => {
                  const key = sku.sku_id || sku.id || sku.name;
                  const active = key === (selectedSku.sku_id || selectedSku.id);
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`h5-sku-option${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setSelectedSkuId(key)}
                    >
                      <div className="h5-sku-info">
                        <strong>{sku.name}</strong>
                        {sku.description ? <span>{sku.description}</span> : null}
                      </div>
                      <span className="h5-sku-price">
                        {typeof sku.price_fen === "number" ? formatYuan(sku.price_fen) : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
              {!authUser ? (
                <p className="h5-meta-muted">
                  确认前需先通过微信或账号登录，以便将已购图谱永久绑定到你的个人档案。
                </p>
              ) : null}
              {payNotice ? (
                <p className="h5-status-note" role="status">
                  {payNotice}
                </p>
              ) : null}
              {payError ? (
                <p className="h5-error-note" role="alert">
                  {payError}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* 桌面端自然落于正文下方，移动端吸底固定并留足安全底距 */}
          <div className="h5-sticky-bar" role="region" aria-label="底部主操作">
            <div className="h5-sticky-inner">
              {isSuppressed ? (
                <AppLink className="h5-risk-btn h5-full-btn" to="/emergency">
                  打开官方求助热线
                </AppLink>
              ) : purchasableSkus.length > 0 && selectedSku ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-primary h5-full-btn"
                  disabled={payBusy}
                  onClick={() => void handleStartPayment()}
                >
                  {payBusy
                    ? "正在安全创建订单…"
                    : authUser
                      ? `确认并开启陪伴（${typeof selectedSku.price_fen === "number" ? formatYuan(selectedSku.price_fen) : ""}）`
                      : "登录后确认并开启陪伴"}
                </button>
              ) : availabilityMode === "requires_login" ? (
                <AppLink className="cp-btn cp-btn-primary h5-full-btn" to="/login?next=%2Fh5%2Fcheckout">
                  登录后查看我的模式图谱
                </AppLink>
              ) : availabilityMode === "load_failed" ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-primary h5-full-btn"
                  onClick={() => setRetrySeq((n) => n + 1)}
                >
                  重新加载开放状态
                </button>
              ) : (
                <AppLink className="cp-btn cp-btn-primary h5-full-btn" to="/companion/growth?tab=deep">
                  前往我的模式图谱（当前免费使用）
                </AppLink>
              )}
            </div>
          </div>

          <p className="h5-disclaimer">{NON_MEDICAL_DISCLAIMER}</p>
        </main>
      </div>
    </div>
  );
}

export default H5CheckoutPage;
