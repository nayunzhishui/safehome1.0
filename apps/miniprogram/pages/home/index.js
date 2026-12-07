// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 「此刻」首页（W4-03 / DEF-02/03/20/24/25/26）：5 秒 2 步免打字分诊 → 今日唯一 1 张 3 分钟微动作卡。
// 首屏只发 1 个请求 GET /api/home/bootstrap（匿名也返回 200）；簇列表先用同源离线兜底包渲染，杜绝白屏。
// 高紧绷（8–10）或风控要求确认时，先走「1 句安全确认卡」，再推 60 秒躯体落地卡；整页不挂任何付费元件。
const { createSafeHomeApi } = require("../../services/api");
const { captureAuthSession, getAuthUser, isCurrentAuthSession, isLoggedIn } = require("../../utils/authGuard");
const { buildGreeting } = require("../../utils/greeting");
const { navMetrics } = require("../../utils/nav-metrics");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../utils/uiTheme");
const rules = require("../../utils/generatedRiskRules");
const triageBundle = require("../../utils/generatedTriageClusters");
const safetyState = require("../../utils/safetyState");

const api = createSafeHomeApi();

const PRIVACY_NOTICE_VERSION = "2026.10-privacy-notice-v1";
const PRIVACY_NOTICE_KEY = "safehome_privacy_notice_seen";
const RESONANCE_KEY = "safehome_peer_resonance";
const REMINDER_KEY = "safehome_gentle_reminder_once";
const LOCAL_RECORDS_KEY = "safehome_home_micro_records";
const HIGH_MIN = 8;
const RECORD_DEBOUNCE_MS = 1500;
const HOUR_MS = 3600 * 1000;

// 第 1 格：每簇一句不评判的正常化共鸣（≤25 字）。
const NORMALIZE = {
  "CL-01": "催到这一步还在坚持，说明你很在意孩子。",
  "CL-02": "早上兵荒马乱很正常，你已经在尽力了。",
  "CL-03": "睡前的拉扯最磨人，累了也很正常。",
  "CL-04": "被顶回来会难受，这不代表你做错了。",
  "CL-05": "看到通知心里一紧，很多家长都会这样。",
  "CL-06": "两头压着喘不过气，不是你不够好。",
  "CL-07": "这一刻火气顶上来，说明你已经扛了很久。",
};
const CLUSTER_ICONS = {
  "CL-01": "book",
  "CL-02": "clock",
  "CL-03": "lock",
  "CL-04": "message",
  "CL-05": "bell",
  "CL-06": "compass",
  "CL-07": "leaf",
};
const DAILY_TOOLS = [
  { id: "assessment", title: "测一测", subtitle: "入门自评与解读", icon: "book", tone: "celadon", url: "/pages/assessment/index" },
  { id: "thermometer", title: "情绪温度计", subtitle: "记分与走势曲线", icon: "chart", tone: "clay", url: "/pages/thermometer/index" },
  { id: "diary", title: "记一件事", subtitle: "写下小事获回信", icon: "pen", tone: "clay", url: "/pages/diary-form/index" },
  { id: "weekly", title: "本周复盘", subtitle: "模式图谱与复盘", icon: "compass", tone: "celadon", url: "/pages/weekly-report/index" },
];
const STEP_1_TITLE = "先点一个最贴近眼下的画面（只选 1 个）";
const STEP_2_TITLE = "这会儿胸口或太阳穴有多紧绷？";
const DEFAULT_NORMALIZE = "这一刻不好受，先照顾好你自己。";
const COLD_LINE = "如果孩子没回应、摆冷脸：先退半步，留一句“等你缓一缓我们再聊”就够了。";
// 卡片正文取不到（离线或未过审）时的通用三步，只含安全的躯体降温动作。
const GENERIC_STEPS = [
  "先停下手里的事，两只脚踩稳地面。",
  "慢慢呼气三次，让呼气比吸气长一些。",
  "用比刚才低一点的声音说一句短话，或先去喝口水。",
];

function readStorage(key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    return value === "" || value === undefined || value === null ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    wx.setStorageSync(key, value);
    return true;
  } catch (error) {
    return false;
  }
}

function navigateSafe(url, { fallbackRedirect = false } = {}) {
  if (!url) return;
  wx.navigateTo({
    url,
    fail() {
      if (fallbackRedirect && typeof wx.redirectTo === "function") {
        wx.redirectTo({
          url,
          fail() {
            wx.showToast({ title: "页面打开失败，请返回上一页后重试", icon: "none" });
          },
        });
        return;
      }
      wx.showToast({ title: "页面打开失败，请返回上一页后重试", icon: "none" });
    },
  });
}

function scopedKey(key) {
  try {
    wx.removeStorageSync(key);
  } catch (error) {}
  const userId = isLoggedIn() && (getAuthUser() || {}).id;
  return `${key}:${userId ? `user:${userId}` : "guest"}`;
}

function pendingRecords() {
  const records = readStorage(LOCAL_RECORDS_KEY, []);
  return Array.isArray(records) ? records : [];
}

function clientId() {
  return `home-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function bandFor(temperature) {
  if (temperature <= 3) return "0_to_3_low";
  if (temperature <= 7) return "4_to_7_mid";
  return "8_to_10_high";
}

function validClusters(raw) {
  const list = raw && Array.isArray(raw.scene_clusters) ? raw.scene_clusters : [];
  const usable = list.filter((item) => item && item.cluster_id && item.button_label && item.routes_by_temperature);
  return usable.length ? usable : triageBundle.scene_clusters;
}

function clusterOptions(clusters, selectedId) {
  return clusters.map((item) => ({
    id: item.cluster_id,
    label: item.button_label,
    icon: CLUSTER_ICONS[item.cluster_id] || "leaf",
    selected: item.cluster_id === selectedId,
  }));
}

function peerText(peerCounts, cluster) {
  const list = peerCounts && Array.isArray(peerCounts.clusters) ? peerCounts.clusters : [];
  const minN = (peerCounts && Number(peerCounts.min_n)) || 10;
  const entry = list.find((item) => item && item.cluster_id === cluster.cluster_id);
  const n = entry ? Number(entry.n) : 0;
  if (entry && entry.status === "ok" && Number.isFinite(n) && n >= minN) {
    return `近 30 天，有 ${n}+ 位家长也卡在「${entry.scene || cluster.button_label}」`;
  }
  return "很多家长也常卡在这一步，你不用一个人硬扛。";
}

function progressView(pattern, loggedIn) {
  if (!loggedIn) {
    return { percent: 0, text: "登录后，每次记录都会算进 3/7 次《个人养育压力模式图谱》进度，永不清零。", showWeekly: false };
  }
  const p = pattern || {};
  const count = Math.max(0, Number(p.record_count) || 0);
  const initial = Number(p.initial_threshold) || 3;
  const deep = Number(p.deepened_threshold) || 7;
  const percent = Math.min(100, Math.round((count / deep) * 100));
  if (count < initial) return { percent, text: `已记录 ${count} 次，再记 ${initial - count} 次，点亮你的初版模式图谱。`, showWeekly: false };
  if (count < deep) return { percent, text: `已记录 ${count} 次，初版图谱已点亮，累计 ${deep} 次解锁深化版。`, showWeekly: true };
  return { percent: 100, text: `已记录 ${count} 次，深化版模式图谱已就绪。`, showWeekly: true };
}

function cardView(options) {
  const { cardId, cluster, route, detail, loading, swapLabel } = options;
  const steps = detail && Array.isArray(detail.steps)
    ? detail.steps.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 3)
    : [];
  const audioSrc = detail ? String(detail.audio_url || detail.audio_file_id || detail.file_id || "") : "";
  return {
    id: cardId,
    title: (detail && (detail.user_facing_title || detail.title)) || (loading ? "正在准备这张小卡" : "先让自己缓一缓"),
    normalize: NORMALIZE[cluster.cluster_id] || DEFAULT_NORMALIZE,
    why: (route && route.why_this_card) || "",
    steps: steps.length ? steps : GENERIC_STEPS,
    coldLine: COLD_LINE,
    audioReady: Boolean(detail && detail.audio_ready === true && audioSrc),
    audioSrc,
    swapLabel: swapLabel || "",
    loading: Boolean(loading),
    fallback: !detail,
  };
}

Page({
  data: {
    ...buildGreeting(new Date()),
    uiThemeClass: getUiThemeClass(),
    isMinimalTheme: getUiTheme() === THEME_MINIMAL,
    heroTop: 94,
    heroBotanicalTop: 78,
    statusBarHeight: 44,
    scrolled: false,
    dailyTools: DAILY_TOOLS,
    prompts: triageBundle.prompts,
    step1Title: STEP_1_TITLE,
    step2Title: STEP_2_TITLE,
    privacyNoticeVisible: true,
    recoveryVisible: false,
    recoveryBusy: false,
    reminderNoticeVisible: false,
    clusters: clusterOptions(triageBundle.scene_clusters, ""),
    selectedClusterId: "",
    selectedClusterLabel: "",
    triageCollapsed: false,
    tempValue: 0,
    tempSet: false,
    flow: "pick", // pick → temp → card（grounding 时同一张卡带紧急求助行）
    grounding: false,
    card: null,
    peer: null,
    progress: null,
    loggedIn: false,
    afterValue: 0,
    afterSet: false,
    saving: false,
    afterMessage: "",
    reminderOn: false,
    confirmShow: false,
    confirmCard: null,
    homeOverviewError: "",
    disclaimer: triageBundle.non_medical_disclaimer,
  },

  onLoad() {
    this._clusters = triageBundle.scene_clusters;
    this._cardCache = {};
    this._cardToken = 0;
    this._triageRecorded = false;
    this._triageRecordedHigh = false;
    const nav = navMetrics();
    this.setData({
      uiThemeClass: getUiThemeClass(),
      isMinimalTheme: getUiTheme() === THEME_MINIMAL,
      heroTop: Math.round(nav.navBottom + 6),
      heroBotanicalTop: Math.max(0, Math.round(nav.navBottom - 10)),
      statusBarHeight: Math.round(nav.statusBar),
    });
  },

  onPageScroll(event) {
    const next = Boolean(event && Number(event.scrollTop) > 12);
    if (next !== this.data.scrolled) {
      this.setData({ scrolled: next });
    }
  },

  onShow() {
    const loggedIn = isLoggedIn();
    if (!this._session || !isCurrentAuthSession(this._session)) {
      this._bootstrap = null;
      this._triageRecorded = false;
      this._triageRecordedHigh = false;
      this._triageSubmission = null;
      if (this._recordTimer) {
        clearTimeout(this._recordTimer);
        this._recordTimer = null;
      }
      this.setData({
        peer: null,
        afterMessage: "",
        afterSet: false,
        afterValue: 0,
        saving: false,
        reminderNoticeVisible: false,
        homeOverviewError: "",
        confirmShow: false,
        confirmCard: null,
        recoveryVisible: false,
        recoveryBusy: false,
      });
    }
    this._session = captureAuthSession();
    const reminder = readStorage(scopedKey(REMINDER_KEY), null);
    const now = Date.now();
    const reminderDue = Boolean(reminder && reminder.enabled && now >= Number(reminder.remind_after) && now <= Number(reminder.remind_after) + 48 * HOUR_MS);
    if (reminderDue) writeStorage(scopedKey(REMINDER_KEY), { enabled: false, shown_at: now });
    this.setData({
      ...buildGreeting(new Date()),
      uiThemeClass: getUiThemeClass(),
      isMinimalTheme: getUiTheme() === THEME_MINIMAL,
      loggedIn,
      privacyNoticeVisible: readStorage(PRIVACY_NOTICE_KEY, "") !== PRIVACY_NOTICE_VERSION,
      reminderNoticeVisible: reminderDue || this.data.reminderNoticeVisible,
      reminderOn: Boolean(reminder && reminder.enabled && !reminderDue),
      progress: progressView(this._bootstrap && this._bootstrap.pattern_progress, loggedIn),
    });
    this.loadBootstrap();
  },

  onUnload() {
    this._disposed = true;
    if (this._recordTimer) clearTimeout(this._recordTimer);
    this._recordTimer = null;
  },

  // ---------- 单请求聚合底座 ----------
  loadBootstrap({ syncPending = true } = {}) {
    if (this._bootLoading && isCurrentAuthSession(this._bootSession)) return this._bootLoading;
    const session = captureAuthSession();
    this._bootSession = session;
    const loading = (syncPending ? this.syncPendingRecords(session) : Promise.resolve())
      .then(() => {
        if (this._disposed || !isCurrentAuthSession(session)) return null;
        return api.getHomeBootstrap();
      })
      .then((data) => {
        if (this._disposed || !isCurrentAuthSession(session) || !data) return;
        this.applyBootstrap(data || {});
      })
      .catch((error) => {
        if (this._disposed || !isCurrentAuthSession(session)) return;
        this.setData({ homeOverviewError: (error && error.message) || "同行数据和图谱进度暂时没取到，分诊和微动作照常可用。" });
      })
      .finally(() => {
        if (this._bootSession === session) this._bootLoading = null;
      });
    this._bootLoading = loading;
    return loading;
  },

  syncPendingRecords(session) {
    if (!session.userId || !isCurrentAuthSession(session) || this.data.saving) return Promise.resolve();
    if (this._pendingSync) {
      return this._pendingSession.userId === session.userId && this._pendingSession.token === session.token
        ? this._pendingSync : this._pendingSync.then(() => this.syncPendingRecords(session));
    }
    this._pendingSession = session;
    const syncing = (async () => {
      for (const pending of pendingRecords()) {
        if (this._disposed || !isCurrentAuthSession(session)) break;
        if (pending.owner_id !== null && pending.owner_id !== session.userId) continue;
        const record = { ...pending, client_id: pending.client_id || `home-${pending.at}`, owner_id: session.userId };
        if (!record.diary) {
          record.diary = {
            scene: ((this._clusters || []).find((cluster) => cluster.cluster_id === record.cluster_id) || {}).button_label || "当下记录",
            event_description: `首页微动作练习：紧绷分从 ${record.before} 分到 ${record.after} 分`,
            parent_emotion: record.after <= 3 ? "平静" : record.after <= 6 ? "紧张" : "烦躁",
            parent_emotion_intensity: Math.max(1, record.after),
            event_time: new Date(record.at).toISOString(),
            client_submission_id: `${record.client_id}-diary`,
          };
        }
        if (!this.saveLocalRecord(record)) break;
        try {
          if (!await this.persistLocalRecord(record, session)) break;
        } catch (error) {
          break;
        }
      }
    })().finally(() => {
      if (this._pendingSync === syncing) this._pendingSync = null;
    });
    this._pendingSync = syncing;
    return syncing;
  },

  async persistLocalRecord(record, session) {
    if (this._disposed || !isCurrentAuthSession(session)) return false;
    if (record.sync_stage !== "diary") {
      const result = await api.createEmotionThermometer({
        intensity_level: record.after,
        scene_cluster: record.cluster_id,
        created_at: new Date(record.at).toISOString(),
        client_submission_id: `${record.client_id}-thermometer`,
      });
      record.sync_stage = "diary";
      this.saveLocalRecord(record);
      if (this._disposed || !isCurrentAuthSession(session)) return false;
      this.handleServerRisk(result && result.risk_assessment);
    }
    const result = await api.createDiary(record.diary);
    writeStorage(LOCAL_RECORDS_KEY, pendingRecords().filter((pending) => pending.client_id !== record.client_id));
    if (this._disposed || !isCurrentAuthSession(session)) return false;
    this.handleServerRisk(result && result.risk_assessment);
    return true;
  },

  applyBootstrap(data) {
    this._bootstrap = data;
    this._clusters = validClusters(data.triage_clusters);
    const safety = data.safety_state && typeof data.safety_state === "object" ? data.safety_state : null;
    if (safety) safetyState.applyRiskAssessment(safety);
    const cluster = this.currentCluster();
    this.setData({
      homeOverviewError: "",
      clusters: clusterOptions(this._clusters, this.data.selectedClusterId),
      recoveryVisible: Boolean(safety && safety.recovery_prompt_eligible === true),
      progress: progressView(data.pattern_progress, this.data.loggedIn),
      peer: cluster && this.data.peer ? { ...this.data.peer, text: peerText(data.peer_counts, cluster) } : this.data.peer,
    });
    if (safety && safety.needs_confirmation === true && !this.data.confirmShow) {
      this.openConfirm(safety.confirmation_card);
    }
  },

  retryHomeData() {
    this.loadBootstrap();
  },

  currentCluster() {
    const id = this.data.selectedClusterId;
    return id ? (this._clusters || []).find((item) => item.cluster_id === id) || null : null;
  },

  // ---------- Step 1：选画面 ----------
  selectCluster(event) {
    const id = event.currentTarget.dataset.id;
    if (!id || id === this.data.selectedClusterId) return;
    this._triageRecorded = false;
    this._triageRecordedHigh = false;
    this._triageSubmission = null;
    if (this._recordTimer) {
      clearTimeout(this._recordTimer);
      this._recordTimer = null;
    }
    this._cardToken += 1;
    const picked = (this._clusters || []).find((item) => item.cluster_id === id);
    this.setData({
      selectedClusterId: id,
      selectedClusterLabel: (picked && picked.button_label) || "",
      triageCollapsed: false,
      clusters: clusterOptions(this._clusters, id),
      flow: "temp",
      tempSet: false,
      tempValue: 0,
      card: null,
      grounding: false,
      afterSet: false,
      afterMessage: "",
    });
  },

  expandTriage() {
    this.setData({ triageCollapsed: false });
  },

  collapseTriage() {
    if (this.data.flow === "card" && this.data.card) {
      this.setData({ triageCollapsed: true });
    }
  },

  // ---------- Step 2：滑紧绷分 ----------
  onTempChange(event) {
    this.setData({ tempValue: Number(event.detail.value) || 0, tempSet: true });
  },

  onTempCommit(event) {
    const value = Math.max(0, Math.min(10, Math.round(Number(event.detail.value) || 0)));
    this.setData({ tempValue: value, tempSet: true });
    this.runTriage(value);
  },

  runTriage(temperature) {
    const cluster = this.currentCluster();
    if (!cluster) return;
    const route = cluster.routes_by_temperature[bandFor(temperature)] || {};
    let offline = null;
    try {
      offline = rules.evaluateOfflineRisk({ temperature, scene_cluster: cluster.cluster_id }, { state: safetyState.getEngineState() });
      safetyState.applyRiskAssessment(offline);
    } catch (error) {
      offline = null;
    }
    this.scheduleRecord(temperature);
    const needsConfirm = Boolean((offline && offline.needs_confirmation) || (cluster.cluster_id === "CL-07" && temperature >= HIGH_MIN));
    if (needsConfirm) {
      this.openConfirm(offline && offline.confirmation_card);
      this.enterGrounding(cluster, true);
      return;
    }
    if (temperature >= HIGH_MIN) {
      this.enterGrounding(cluster);
      return;
    }
    this.showCard(route.primary_card_id, cluster, route, false);
  },

  // 已登录才记录温度并接收服务端风控；同一次分诊最多记 1 次，滑动停稳 1.5 秒后才发；
  // 若从低/中分升级到 >=8 高紧绷且尚未上报高紧绷，允许追加一次高紧绷上报以触发服务端风控评估。
  scheduleRecord(temperature) {
    const isHigh = temperature >= HIGH_MIN;
    if (!isLoggedIn()) return;
    if (this._triageRecorded && !(isHigh && !this._triageRecordedHigh)) return;
    const session = captureAuthSession();
    if (this._recordTimer) clearTimeout(this._recordTimer);
    const clusterId = this.data.selectedClusterId;
    this._recordTimer = setTimeout(() => {
      this._recordTimer = null;
      const escalatingToHigh = isHigh && !this._triageRecordedHigh;
      if (
        this._disposed ||
        !isCurrentAuthSession(session) ||
        clusterId !== this.data.selectedClusterId ||
        (this._triageRecorded && !escalatingToHigh)
      ) {
        return;
      }
      const prevRecorded = Boolean(this._triageRecorded);
      const prevRecordedHigh = Boolean(this._triageRecordedHigh);
      this._triageRecorded = true;
      if (isHigh) this._triageRecordedHigh = true;
      if (!this._triageSubmission || this._triageSubmission.temperature !== temperature) {
        this._triageSubmission = { id: clientId(), temperature };
      }
      const submissionId = this._triageSubmission.id;
      api.trackProductEvent("triage_complete", { cluster_id: clusterId, band: bandFor(temperature) }).catch(() => {});
      api
        .createEmotionThermometer({ intensity_level: temperature, scene_cluster: clusterId, client_submission_id: submissionId })
        .then((record) => {
          if (isCurrentAuthSession(session)) this.handleServerRisk(record && record.risk_assessment);
        })
        .catch(() => {
          if (isCurrentAuthSession(session) && clusterId === this.data.selectedClusterId) {
            if (!prevRecorded) this._triageRecorded = false;
            if (isHigh && !prevRecordedHigh) this._triageRecordedHigh = false;
          }
        });
    }, RECORD_DEBOUNCE_MS);
  },

  handleServerRisk(ra) {
    if (!ra || typeof ra !== "object" || this._disposed) return;
    safetyState.applyRiskAssessment(ra);
    if (ra.risk_tier === "high" || ra.risk_level === "high") {
      const subtype = ra.risk_subtype && ra.risk_subtype !== "none" ? ra.risk_subtype : "";
      navigateSafe(`/pages/emergency-guide/index${subtype ? `?subtype=${encodeURIComponent(subtype)}` : ""}`, { fallbackRedirect: true });
      return;
    }
    if (ra.needs_confirmation && !this.data.confirmShow) {
      this.openConfirm(ra.confirmation_card);
      const cluster = this.currentCluster();
      if (cluster) this.enterGrounding(cluster, false, this.data.afterSet);
    }
  },

  openConfirm(card) {
    this.setData({ confirmShow: true, confirmCard: card && Array.isArray(card.options) ? card : null });
  },

  onSafetyConfirmResolve(event) {
    const detail = event.detail || {};
    const actionId = detail.action_id || "timeout_or_dismiss";
    this.setData({ confirmShow: false });
    let offlineResolved = null;
    try {
      offlineResolved = rules.resolveOfflineConfirmation(actionId, safetyState.getEngineState());
      safetyState.applyRiskAssessment(offlineResolved);
    } catch (error) {
      offlineResolved = null;
    }
    if (isLoggedIn()) {
      api
        .confirmSafetyCard(actionId)
        .then((res) => {
          const ra = res && (res.risk_assessment || res);
          if (ra && typeof ra === "object") safetyState.applyRiskAssessment(ra);
        })
        .catch(() => {});
    }
    if (actionId === "confirm_safety_help") {
      const subtype = detail.subtype || (offlineResolved && offlineResolved.risk_subtype !== "none" ? offlineResolved.risk_subtype : "") || "H1_self_harm_parent";
      navigateSafe(`/pages/emergency-guide/index?subtype=${encodeURIComponent(subtype)}`, { fallbackRedirect: true });
    }
    const cluster = this.currentCluster();
    if (cluster) this.enterGrounding(cluster, true);
  },

  // ---------- 微动作卡 ----------
  enterGrounding(cluster, forceBodyGrounding = false, preserveAfter = false) {
    const route = cluster.routes_by_temperature["8_to_10_high"] || {};
    const cardId = forceBodyGrounding
      ? triageBundle.grounding_fallback_card
      : (route.primary_card_id || triageBundle.grounding_fallback_card);
    this.showCard(cardId, cluster, route, true, preserveAfter);
  },

  swapLabelFor(cardId, route) {
    if (!route) return "";
    if (route.backup_card_id && cardId !== route.backup_card_id) return "换一张";
    if (route.backup_card_id && cardId === route.backup_card_id) return "换回上一张";
    if (route.post_cool_card_id && cardId !== route.post_cool_card_id) return "降温后看下一步";
    if (route.post_cool_card_id && cardId === route.post_cool_card_id) return "回到身体落地";
    return "";
  },

  showCard(cardId, cluster, route, grounding, preserveAfter = false) {
    const id = cardId || triageBundle.grounding_fallback_card;
    this._route = route || {};
    const resonance = readStorage(scopedKey(RESONANCE_KEY), {});
    const resonated = Boolean(resonance && resonance[cluster.cluster_id] === todayKey());
    this.setData({
      flow: "card",
      triageCollapsed: true,
      selectedClusterLabel: cluster.button_label || this.data.selectedClusterLabel,
      grounding,
      peer: { text: peerText(this._bootstrap && this._bootstrap.peer_counts, cluster), resonated, busy: false },
      ...(preserveAfter ? {} : { afterValue: this.data.tempValue, afterSet: false, afterMessage: "" }),
    });
    this.loadCard(id, cluster);
  },

  loadCard(cardId, cluster) {
    const token = ++this._cardToken;
    const route = this._route || {};
    const swapLabel = this.swapLabelFor(cardId, route);
    const cached = this._cardCache[cardId];
    if (cached !== undefined) {
      this.setData({ card: cardView({ cardId, cluster, route, detail: cached, loading: false, swapLabel }) });
      return;
    }
    this.setData({ card: cardView({ cardId, cluster, route, detail: null, loading: true, swapLabel }) });
    api
      .getCardDetail(cardId)
      .then((detail) => {
        this._cardCache[cardId] = detail && typeof detail === "object" ? detail : null;
      })
      .catch(() => {
        this._cardCache[cardId] = null;
      })
      .finally(() => {
        if (this._disposed || token !== this._cardToken) return;
        this.setData({ card: cardView({ cardId, cluster, route, detail: this._cardCache[cardId], loading: false, swapLabel }) });
      });
  },

  onCardSwap() {
    const cluster = this.currentCluster();
    const route = this._route || {};
    const current = this.data.card && this.data.card.id;
    if (!cluster || !current) return;
    let target = "";
    if (route.backup_card_id) target = current === route.backup_card_id ? route.primary_card_id : route.backup_card_id;
    else if (route.post_cool_card_id) target = current === route.post_cool_card_id ? route.primary_card_id : route.post_cool_card_id;
    if (target) this.loadCard(target, cluster);
  },

  onCardDetail() {
    const id = this.data.card && this.data.card.id;
    if (id) navigateSafe(`/pages/training-card/index?card_ids=${encodeURIComponent(id)}`);
  },

  onResonate() {
    const cluster = this.currentCluster();
    const peer = this.data.peer;
    if (!cluster || !peer || peer.resonated || this._resonating) return;
    const session = captureAuthSession();
    const clusterId = cluster.cluster_id;
    this._resonating = true;
    const map = { ...readStorage(scopedKey(RESONANCE_KEY), {}) };
    map[clusterId] = todayKey();
    writeStorage(scopedKey(RESONANCE_KEY), map);
    this.setData({ peer: { ...peer, resonated: true, busy: true } });
    api
      .postPeerResonance(clusterId)
      .catch(() => null)
      .then(() => {
        if (this._disposed || !isCurrentAuthSession(session) || this.data.selectedClusterId !== clusterId || !this.data.peer) return;
        const lit = Object.keys(map).length;
        this.setData({ "peer.busy": false });
        wx.showToast({ title: lit > 1 ? `你已在 ${lit} 个画面点过“我也是”` : "收到，你不是一个人", icon: "none" });
      })
      .finally(() => {
        this._resonating = false;
      });
  },

  onAfterChange(event) {
    this.setData({ afterValue: Number(event.detail.value) || 0, afterSet: true });
  },

  onRecordAfter(event) {
    if (this.data.saving) return;
    const after = Math.max(0, Math.min(10, Math.round(Number(event.detail.value) || 0)));
    const before = this.data.tempValue;
    const cluster = this.currentCluster();
    let message = "分数没变也没关系，你已经停下来照顾了自己。";
    if (after < before) message = `从 ${before} 分降到 ${after} 分，这 3 分钟没有白做。`;
    if (after > before) message = "比刚才更紧了一点，先别硬撑，可以再跟一轮呼吸，或点上方的紧急求助。";
    const session = captureAuthSession();
    const localRecord = {
      client_id: clientId(), owner_id: session.userId || null,
      cluster_id: cluster ? cluster.cluster_id : "", card_id: this.data.card ? this.data.card.id : "",
      before, after, at: Date.now(), sync_stage: "thermometer",
    };
    localRecord.diary = {
      scene: (cluster && cluster.button_label) || "当下记录",
      event_description: `首页微动作练习（${(this.data.card && this.data.card.title) || "微动作练习"}）：紧绷分从 ${before} 分到 ${after} 分`,
      parent_emotion: after <= 3 ? "平静" : after <= 6 ? "紧张" : "烦躁",
      parent_emotion_intensity: Math.max(1, after),
      event_time: new Date(localRecord.at).toISOString(),
      client_submission_id: `${localRecord.client_id}-diary`,
    };
    const savedLocally = this.saveLocalRecord(localRecord);
    this.setData({ afterValue: after, afterSet: true, afterMessage: message });
    if (after >= HIGH_MIN && cluster && !this.data.grounding) this.enterGrounding(cluster, false, true);
    if (!isLoggedIn()) {
      this.setData({ afterMessage: `${message} ${savedLocally ? "这次先记在手机上，登录后会自动补传并计入 3/7 次模式图谱进度。" : "手机暂存失败，请稍后重新记录。"}` });
      return;
    }
    this.setData({ saving: true });
    api.trackProductEvent("micro_card_completed", { cluster_id: localRecord.cluster_id, card_id: localRecord.card_id }).catch(() => {});
    this.persistLocalRecord(localRecord, session)
      .then((synced) => {
        if (!synced || this._disposed || !isCurrentAuthSession(session)) return;
        this.setData({ saving: false, afterMessage: message });
        this.loadBootstrap({ syncPending: false });
      })
      .catch((error) => {
        const retained = this.saveLocalRecord(localRecord);
        if (this._disposed || !isCurrentAuthSession(session)) return;
        const declined = error && (error.code === "consent_declined" || error.code === "consent_required");
        const reason = declined ? "尚未同意数据说明" : "因网络暂未同步";
        const status = localRecord.sync_stage === "diary"
          ? `降温分数已保存，本次练习笔记${reason}`
          : `本次降温分数和练习笔记${reason}`;
        this.setData({ saving: false, afterMessage: `${message} ${status}，${retained ? "已暂存在本机稍后自动补传。" : "本机暂存也未成功，请稍后重新记录。"}` });
        this.loadBootstrap({ syncPending: false });
      });
  },

  saveLocalRecord(record) {
    const next = pendingRecords().filter((pending) => pending.client_id
      ? pending.client_id !== record.client_id
      : pending.at !== record.at);
    return writeStorage(LOCAL_RECORDS_KEY, next.concat([record]));
  },

  onReminderToggle(event) {
    const on = Boolean(event.detail && event.detail.value);
    if (on) {
      writeStorage(scopedKey(REMINDER_KEY), { enabled: true, set_at: Date.now(), remind_after: Date.now() + 22 * HOUR_MS });
    } else {
      writeStorage(scopedKey(REMINDER_KEY), { enabled: false });
    }
    this.setData({ reminderOn: on });
    wx.showToast({ title: on ? "好，明天此时轻轻提醒你一次" : "已关闭这次提醒", icon: "none" });
  },

  dismissReminderNotice() {
    this.setData({ reminderNoticeVisible: false });
  },

  // ---------- 恢复横幅 ----------
  onResumeNormal() {
    if (this.data.recoveryBusy) return;
    if (!isLoggedIn()) {
      const resumed = safetyState.resumeNormalPractice();
      this.setData({ recoveryVisible: !resumed });
      return;
    }
    this.setData({ recoveryBusy: true });
    api
      .resumeSafetyNormal()
      .then(() => {
        safetyState.resumeNormalPractice();
        if (this._disposed) return;
        this.setData({ recoveryVisible: false, recoveryBusy: false });
        this.loadBootstrap();
      })
      .catch((error) => {
        if (this._disposed) return;
        this.setData({ recoveryBusy: false });
        wx.showToast({ title: (error && error.message) || "暂时没能恢复，请稍后再试", icon: "none" });
      });
  },

  // ---------- 隐私与跳转 ----------
  openPrivacyNotice() {
    navigateSafe("/subpackages/tools/pages/settings-detail/index?type=privacy");
  },

  acknowledgePrivacyNotice() {
    // 点“知道了”只表示读过提醒，不代表同意任何数据用途。
    writeStorage(PRIVACY_NOTICE_KEY, PRIVACY_NOTICE_VERSION);
    this.setData({ privacyNoticeVisible: false });
  },

  openEmergencyGuide() {
    navigateSafe("/pages/emergency-guide/index", { fallbackRedirect: true });
  },

  openEmergencyResources() {
    navigateSafe("/pages/emergency-resources/index", { fallbackRedirect: true });
  },

  openWeeklyReport() {
    navigateSafe("/pages/weekly-report/index");
  },

  openDailyTool(event) {
    const url = event.currentTarget.dataset.url;
    if (url) navigateSafe(url);
  },

  openTrainingTab() {
    if (typeof wx !== "undefined" && typeof wx.switchTab === "function") {
      wx.switchTab({ url: "/pages/training/index" });
    }
  },
});
