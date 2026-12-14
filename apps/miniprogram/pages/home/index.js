// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
const { createSafeHomeApi } = require("../../services/api");
const { captureAuthSession, getAuthUser, isCurrentAuthSession, isLoggedIn } = require("../../utils/authGuard");
const { buildGreeting } = require("../../utils/greeting");
const { navMetrics } = require("../../utils/nav-metrics");
const { getUiTheme, getUiThemeClass, THEME_MINIMAL } = require("../../utils/uiTheme");
const { acceptLocalNotice } = require("../../utils/serviceConsent");
const rules = require("../../utils/generatedRiskRules");
const triageBundle = require("../../utils/generatedTriageClusters");
const safetyState = require("../../utils/safetyState");
const { PROGRAM_LIST_URL, resolveHomeSpecialtyCard } = require("../../utils/specialtyRegistry");
const {
 CHILD_STAGE_OPTIONS, loadChildStage, saveChildStage,
 loadCustomScenes, saveCustomScene, replaceCustomScenes,
 loadCloudSyncMeta, pullPerfectionismCloudState, patchPerfectionismCloudFields,
 resolveTriageWorkshopUrl, loadIfThenAnchors,
} = require("../../utils/perfectionismFlow");
const api = createSafeHomeApi();
const PRIVACY_NOTICE_VERSION = "2026.10-privacy-notice-v1";
const PRIVACY_NOTICE_KEY = "safehome_privacy_notice_seen";
const RESONANCE_KEY = "safehome_peer_resonance";
const REMINDER_KEY = "safehome_gentle_reminder_once";
const LOCAL_RECORDS_KEY = "safehome_home_micro_records";
const HIGH_MIN = 8;
const RECORD_DEBOUNCE_MS = 1500;
const HOUR_MS = 3600 * 1000;
const INTERNAL_CODE_RE = /(?:CL|K)-\d+/i;
const NORMALIZE = {
 "CL-01": "催到这一步还在坚持，说明你很在意孩子。",
 "CL-02": "早上兵荒马乱很正常，你已经在尽力了。",
 "CL-03": "睡前的拉扯最磨人，累了也很正常。",
 "CL-04": "被顶回来会难受，这不代表你做错了。",
 "CL-05": "看到通知心里一紧，很多家长都会这样。",
 "CL-06": "两头压着喘不过气，不是你不够好。",
 "CL-07": "这一刻火气顶上来，说明你已经扛了很久。",
};
const DAILY_TOOLS = [
 { id: "assessment", title: "支持性测评", url: "/pages/assessment/index" },
 { id: "thermometer", title: "情绪温度计", url: "/pages/thermometer/index" },
 { id: "diary", title: "记一件事", url: "/pages/diary-form/index" },
 { id: "weekly", title: "本周复盘", url: "/pages/weekly-report/index" },
];
const STEP_1_TITLE = "先点一个最贴近眼下的画面";
const STEP_2_TITLE = "这会儿胸口或太阳穴有多紧绷？";
const DEFAULT_NORMALIZE = "这一刻不好受，先照顾好你自己。";
const COLD_LINE = "如果孩子没回应、摆冷脸：先退半步，留一句“等你缓一缓我们再聊”就够了。";
const GENERIC_STEPS = [
 "先停下手里的事，两只脚踩稳地面。",
 "慢慢呼气三次，让呼气比吸气长一些。",
 "用比刚才低一点的声音说一句短话，或先去喝口水。",
];
const BASE_RESET_DATA = {
 selectedExpandedId: "", selectedSubScene: "", activeCustomSceneText: "",
 triageCollapsed: false, tempSet: false, tempValue: 0, quietLock: false,
 card: null, workshopLink: null, grounding: false, afterSet: false, afterMessage: "",
};
function readStorage(key, fallback) {
 try { const v = wx.getStorageSync(key); return v === "" || v === undefined || v === null ? fallback : v; } catch (e) { return fallback; }
}
function writeStorage(key, value) {
 try { wx.setStorageSync(key, value); return true; } catch (e) { return false; }
}
function navigateSafe(url, { fallbackRedirect = false } = {}) {
 if (!url) return;
 const toast = () => wx.showToast({ title: "页面打开失败，请返回上一页后重试", icon: "none" });
 wx.navigateTo({
  url,
  fail() {
   if (fallbackRedirect && typeof wx.redirectTo === "function") wx.redirectTo({ url, fail: toast });
   else toast();
  },
 });
}
function scopedKey(key) {
 try { wx.removeStorageSync(key); } catch (e) {}
 const uid = isLoggedIn() && (getAuthUser() || {}).id;
 return `${key}:${uid ? `user:${uid}` : "guest"}`;
}
const pendingRecords = () => { const r = readStorage(LOCAL_RECORDS_KEY, []); return Array.isArray(r) ? r : []; };
const clientId = () => `home-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const bandFor = (t) => (t <= 3 ? "0_to_3_low" : t <= 7 ? "4_to_7_mid" : "8_to_10_high");
const simpleBand = (t) => (t <= 3 ? "low" : t <= 7 ? "mid" : "high");
const deltaBucketFor = (b, a) => { const d = b - a; return d >= 3 ? "down_3plus" : d >= 1 ? "down_1_2" : d === 0 ? "flat" : "up"; };
const NIGHT_BEDTIME_CARD = {
 kicker: "夜间轻收尾", title: "睡前 90 秒合上今天", subtitle: "把今晚反复回放的小事放进明早抽屉",
 stampText: "合上今天", stampTone: "celadon", url: "/subpackages/workshops/pages/workshop-hub/index?workshop=bedtime",
};
function homeSpecialtyForNow() {
 return new Date().getHours() >= 21 ? NIGHT_BEDTIME_CARD : resolveHomeSpecialtyCard();
}
function homeProgressLinkText(pattern, loggedIn) {
 if (!loggedIn) return "";
 const p = pattern || {}, c = Math.max(0, Number(p.record_count) || 0), ini = Number(p.initial_threshold) || 3;
 if (c <= 0) return "";
 return c < ini ? `已记 ${c} 次，再记 ${ini - c} 次点亮图谱 ›` : "查看我的模式图谱 ›";
}
function homeAnchorEchoText() {
 const list = typeof loadIfThenAnchors === "function" ? loadIfThenAnchors() : [];
 const a = Array.isArray(list) && list[0] ? list[0] : null;
 if (!a) return "";
 const tr = String(a.trigger || "").trim().slice(0, 14), ac = String(a.action || "").trim().slice(0, 16);
 if (tr && ac) return `情境锚点：遇到「${tr}」时，先「${ac}」`;
 return ac ? `情境锚点：${ac}` : "";
}
const stageLabel = (c, s = "all") => (c && c.stage_labels && c.stage_labels[s]) || (c && c.button_label) || "";
const subScenesFor = (c, s = "all") => (c && c.sub_scenes && Array.isArray(c.sub_scenes[s]) ? c.sub_scenes[s].slice(0, 3) : []);
function resolveBootstrapData(raw) {
 if (!raw || typeof raw !== "object") return null;
 if (raw.enabled_for_production === false) return { clusters: [], expanded: [] };
 const clusters = Array.isArray(raw.scene_clusters)
  ? raw.scene_clusters.filter((i) => i && i.cluster_id && i.button_label && i.routes_by_temperature)
  : triageBundle.scene_clusters;
 const expanded = Array.isArray(raw.expanded_scenes)
  ? raw.expanded_scenes.filter((i) => i && i.id && i.label && i.cluster_id)
  : (Array.isArray(raw.scene_clusters) && raw.scene_clusters.length === 0 ? [] : (triageBundle.expanded_scenes || []));
 return { clusters, expanded };
}
const clusterOptions = (cs, sel, s = "all") => (cs || []).map((i) => ({ id: i.cluster_id, label: stageLabel(i, s), selected: i.cluster_id === sel }));
const filterExpanded = (es, s, sel) => (Array.isArray(es) ? es : [])
 .filter((i) => i && Array.isArray(i.stages) && i.stages.includes(s))
 .map((i) => ({ id: i.id, label: i.label, cluster_id: i.cluster_id, selected: i.id === sel }));
function sanitizedSceneLabel(raw) {
 const c = String(raw || "").trim().replace(/\s+/g, " ");
 return c && c.length <= 40 && !INTERNAL_CODE_RE.test(c) ? c : "";
}
function validateCustomScene(raw) {
 const c = String(raw || "").trim().replace(/\s+/g, " ");
 if (!c) return { ok: false, reason: "请先用一句话写下此刻画面" };
 if (c.length > 40) return { ok: false, reason: "画面描述控制在 40 字内就好" };
 if (INTERNAL_CODE_RE.test(c)) return { ok: false, reason: "请用日常中文描述，不用填写编号" };
 return { ok: true, text: c };
}
function peerText(peerCounts, cluster) {
 const list = peerCounts && Array.isArray(peerCounts.clusters) ? peerCounts.clusters : [];
 const minN = (peerCounts && Number(peerCounts.min_n)) || 10;
 const entry = list.find((i) => i && i.cluster_id === cluster.cluster_id);
 const n = entry ? Number(entry.n) : 0;
 if (entry && (entry.status === "available" || entry.status === "ok") && Number.isFinite(n) && n >= minN) {
  return `近 30 天，有 ${n}+ 位家长也卡在「${entry.scene || cluster.button_label}」`;
 }
 return "很多家长也常卡在这一步，你不用一个人硬扛。";
}
function progressView(pattern, loggedIn) {
 if (!loggedIn) return { percent: 0, text: "登录后，每次记录都会算进 3/7 次《个人养育压力模式图谱》进度，永不清零。", showWeekly: false };
 const p = pattern || {}, count = Math.max(0, Number(p.record_count) || 0);
 const initial = Number(p.initial_threshold) || 3, deep = Number(p.deepened_threshold) || 7;
 const percent = Math.min(100, Math.round((count / deep) * 100));
 if (count < initial) return { percent, text: `已记录 ${count} 次，再记 ${initial - count} 次，点亮你的初版模式图谱。`, showWeekly: false };
 if (count < deep) return { percent, text: `已记录 ${count} 次，初版图谱已点亮，累计 ${deep} 次解锁深化版。`, showWeekly: true };
 return { percent: 100, text: `已记录 ${count} 次，深化版模式图谱已就绪。`, showWeekly: true };
}
function cardView({ cardId, cluster, route, detail, loading, swapLabel }) {
 const steps = detail && Array.isArray(detail.steps) ? detail.steps.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 3) : [];
 const audioSrc = detail ? String(detail.audio_url || detail.audio_file_id || detail.file_id || "") : "";
 return {
  id: cardId,
  title: (detail && (detail.user_facing_title || detail.title)) || (loading ? "正在准备这张小卡" : "先让自己缓一缓"),
  normalize: NORMALIZE[cluster.cluster_id] || DEFAULT_NORMALIZE,
  why: (route && route.why_this_card) || "",
  steps: steps.length ? steps : GENERIC_STEPS,
  coldLine: COLD_LINE,
  audioReady: Boolean(detail && detail.audio_ready === true && audioSrc),
  audioSrc, swapLabel: swapLabel || "", loading: Boolean(loading), fallback: !detail,
 };
}
Page({
 data: {
  ...buildGreeting(new Date()),
  uiThemeClass: getUiThemeClass(),
  isMinimalTheme: getUiTheme() === THEME_MINIMAL,
  heroTop: 94, heroBotanicalTop: 98, statusBarHeight: 44, scrolled: false,
  dailyTools: DAILY_TOOLS, homeSpecialtyCard: homeSpecialtyForNow(), homeProgressLink: "", homeAnchorEcho: "",
  prompts: triageBundle.prompts, step1Title: STEP_1_TITLE, step2Title: STEP_2_TITLE,
  privacyNoticeVisible: true, recoveryVisible: false, recoveryBusy: false, reminderNoticeVisible: false,
  stageOptions: CHILD_STAGE_OPTIONS, activeStage: "all",
  clusters: clusterOptions(triageBundle.scene_clusters, "", "all"),
  expandedScenes: filterExpanded(triageBundle.expanded_scenes, "all", ""),
  moreScenesOpen: false, customScenes: [], customSceneInput: "", savedCustomSeal: "",
  selectedClusterId: "", selectedClusterLabel: "", subScenes: [],
  flow: "pick", ...BASE_RESET_DATA,
  peer: null, progress: null, loggedIn: false,
  afterValue: 0, saving: false, reminderOn: false, isHighRisk: false,
  confirmShow: false, confirmCard: null, homeOverviewError: "",
  disclaimer: triageBundle.non_medical_disclaimer,
 },
 tapLight() {
  if (this.data.quietLock || this.isHighRiskState()) return;
  try { if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" }); } catch (e) {}
 },
 stageLists(cid, eid, stage) {
  const c = cid ? (this._clusters || []).find((i) => i.cluster_id === cid) || null : null;
  return {
   clusters: clusterOptions(this._clusters, cid, stage),
   expandedScenes: filterExpanded(this._expandedScenes, stage, eid),
   subScenes: subScenesFor(c, stage),
  };
 },
 onLoad() {
  this._clusters = triageBundle.scene_clusters; this._expandedScenes = triageBundle.expanded_scenes || [];
  this._cardCache = {}; this._cardPreviews = {}; this._cardToken = 0; this._cardCycle = []; this._activeExpanded = null;
  this._triageRecorded = false; this._triageRecordedHigh = false; this._consentDeclined = false; this._highRiskActive = false;
  const nav = navMetrics(), stage = loadChildStage();
  this.setData({
   uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL,
   activeStage: stage, ...this.stageLists("", "", stage), customScenes: loadCustomScenes(),
   heroTop: Math.round(nav.navBottom + 6), heroBotanicalTop: Math.round(nav.navBottom + 10), statusBarHeight: Math.round(nav.statusBar),
  });
 },
 onPageScroll(e) { const next = Boolean(e && Number(e.scrollTop) > 12); if (next !== this.data.scrolled) this.setData({ scrolled: next }); },
 onShow() {
  const loggedIn = isLoggedIn(), sessionChanged = !this._session || !isCurrentAuthSession(this._session);
  if (sessionChanged) {
   this._bootstrap = null; this._consentDeclined = false; this._highRiskActive = false;
   this.resetTriageTransient();
   this.setData({
    ...BASE_RESET_DATA, flow: "pick", selectedClusterId: "", selectedClusterLabel: "", subScenes: [],
    peer: null, afterValue: 0, saving: false, reminderNoticeVisible: false, homeOverviewError: "",
    confirmShow: false, confirmCard: null, recoveryVisible: false, recoveryBusy: false,
    customSceneInput: "", savedCustomSeal: "", moreScenesOpen: false,
   });
  }
  this._session = captureAuthSession();
  const d = this.data, stage = loadChildStage(), stageChanged = stage !== d.activeStage, cluster = this.currentCluster();
  const lists = this.stageLists(d.selectedClusterId, d.selectedExpandedId, stage);
  const nextSub = lists.subScenes.includes(d.selectedSubScene) ? d.selectedSubScene : "";
  let nextLabel = d.selectedClusterLabel;
  if (stageChanged && !d.selectedExpandedId && !d.activeCustomSceneText && !nextSub) {
   nextLabel = cluster ? stageLabel(cluster, stage) : "";
  }
  const nextWs = d.flow === "card" && d.card && cluster ? this.resolveWorkshopLinkFor(cluster, d.grounding, stage) : d.workshopLink;
  const rem = readStorage(scopedKey(REMINDER_KEY), null), now = Date.now();
  const remDue = Boolean(rem && rem.enabled && now >= Number(rem.remind_after) && now <= Number(rem.remind_after) + 48 * HOUR_MS);
  if (remDue) writeStorage(scopedKey(REMINDER_KEY), { enabled: false, shown_at: now });
  const highRisk = this.isHighRiskState();
  const quiet = Boolean(highRisk || d.grounding || d.confirmShow || (d.tempSet && d.tempValue >= HIGH_MIN));
  this.setData({
   ...buildGreeting(new Date()), uiThemeClass: getUiThemeClass(), isMinimalTheme: getUiTheme() === THEME_MINIMAL,
   homeSpecialtyCard: homeSpecialtyForNow(), loggedIn, activeStage: stage, ...lists,
   customScenes: loadCustomScenes(), selectedSubScene: nextSub, selectedClusterLabel: nextLabel,
   workshopLink: quiet ? null : nextWs, isHighRisk: highRisk, quietLock: quiet,
   ...(highRisk ? { card: null, grounding: false } : {}),
   privacyNoticeVisible: readStorage(PRIVACY_NOTICE_KEY, "") !== PRIVACY_NOTICE_VERSION,
   reminderNoticeVisible: remDue || d.reminderNoticeVisible, reminderOn: Boolean(rem && rem.enabled && !remDue),
   progress: progressView(this._bootstrap && this._bootstrap.pattern_progress, loggedIn),
   homeProgressLink: highRisk ? "" : homeProgressLinkText(this._bootstrap && this._bootstrap.pattern_progress, loggedIn),
   homeAnchorEcho: highRisk ? "" : homeAnchorEchoText(),
  });
  this.loadBootstrap();
 },
 onHide() {
  if (this._recordTimer) {
   clearTimeout(this._recordTimer);
   this._recordTimer = null;
  }
 },
 onUnload() {
  this._disposed = true;
  if (this._recordTimer) clearTimeout(this._recordTimer);
  this._recordTimer = null;
 },
 loadBootstrap({ syncPending = true } = {}) {
  if (this._bootLoading && isCurrentAuthSession(this._bootSession)) return this._bootLoading;
  const session = captureAuthSession();
  this._bootSession = session;
  if (syncPending) {
   this.syncPendingRecords(session).then((didSync) => {
    if (didSync && !this._disposed && isCurrentAuthSession(session) && !this._bootLoading) {
     this.loadBootstrap({ syncPending: false });
    }
   }).catch(() => {});
  }
  const loading = (this._disposed || !isCurrentAuthSession(session) ? Promise.resolve(null) : api.getHomeBootstrap())
   .then((data) => { if (!this._disposed && isCurrentAuthSession(session) && data) this.applyBootstrap(data || {}); })
   .catch((error) => {
    if (!this._disposed && isCurrentAuthSession(session)) {
     this.setData({ homeOverviewError: (error && error.message) || "同行数据和图谱进度暂时没取到，分诊和微动作照常可用。" });
    }
   })
   .finally(() => { if (this._bootSession === session) this._bootLoading = null; });
  this._bootLoading = loading;
  return loading;
 },
 syncPendingRecords(session) {
  if (this._consentDeclined || !session.userId || !isCurrentAuthSession(session) || this.data.saving) return Promise.resolve(false);
  if (this._pendingSync) return this._pendingSession.userId === session.userId && this._pendingSession.token === session.token ? this._pendingSync : this._pendingSync.then(() => this.syncPendingRecords(session));
  this._pendingSession = session;
  const syncing = (async () => {
   let syncedAny = false;
   for (const p of pendingRecords()) {
    if (this._disposed || this._consentDeclined || !isCurrentAuthSession(session)) break;
    if (p.owner_id !== null && p.owner_id !== session.userId) continue;
    const rec = { ...p, client_id: p.client_id || `home-${p.at}`, owner_id: session.userId };
    if (!rec.sync_stage) rec.sync_stage = rec.diary ? "thermometer" : "checkin";
    if (!this.saveLocalRecord(rec)) break;
    try {
     if (!await this.persistLocalRecord(rec, session)) break;
     syncedAny = true;
    } catch (e) { break; }
   }
   return syncedAny;
  })().finally(() => { if (this._pendingSync === syncing) this._pendingSync = null; });
  this._pendingSync = syncing; return syncing;
 },
 async persistLocalRecord(rec, session) {
  if (this._disposed || !isCurrentAuthSession(session)) return false;
  if (rec.sync_stage === "checkin" || !rec.diary) {
   const res = await api.createCheckin({
    card_id: rec.card_id || "three_second_pause",
    completed: true,
    emotion_before: rec.before,
    emotion_after: rec.after,
    reflection: rec.reflection || "",
    client_submission_id: `${rec.client_id}-checkin`,
   });
   writeStorage(LOCAL_RECORDS_KEY, pendingRecords().filter((p) => p.client_id !== rec.client_id));
   if (this._disposed || !isCurrentAuthSession(session)) return false;
   this.handleServerRisk(res && res.risk_assessment);
   return true;
  }
  if (rec.sync_stage !== "diary") {
   const payload = { intensity_level: rec.after, scene_cluster: rec.cluster_id, created_at: new Date(rec.at).toISOString(), client_submission_id: `${rec.client_id}-thermometer` };
   const sl = sanitizedSceneLabel(rec.scene_label);
   if (sl) payload.scene_label = sl;
   const res = await api.createEmotionThermometer(payload);
   rec.sync_stage = "diary"; this.saveLocalRecord(rec);
   if (this._disposed || !isCurrentAuthSession(session)) return false;
   this.handleServerRisk(res && res.risk_assessment);
  }
  const res = await api.createDiary(rec.diary);
  writeStorage(LOCAL_RECORDS_KEY, pendingRecords().filter((p) => p.client_id !== rec.client_id));
  if (this._disposed || !isCurrentAuthSession(session)) return false;
  this.handleServerRisk(res && res.risk_assessment);
  return true;
 },
 applyBootstrap(data) {
  this._bootstrap = data;
  if (data && data.card_previews && typeof data.card_previews === "object") this._cardPreviews = data.card_previews;
  const parsed = resolveBootstrapData(data && data.triage_clusters);
  if (parsed) { this._clusters = parsed.clusters; this._expandedScenes = parsed.expanded; }
  const safety = data.safety_state && typeof data.safety_state === "object" ? data.safety_state : null;
  if (safety) {
   safetyState.applyRiskAssessment(safety);
   if (safety.risk_tier === "high" || safety.risk_level === "high") this._highRiskActive = true;
  }
  const d = this.data, cluster = this.currentCluster(), highRisk = this.isHighRiskState();
  this.setData({
   homeOverviewError: "", ...this.stageLists(d.selectedClusterId, d.selectedExpandedId, d.activeStage),
   recoveryVisible: Boolean(safety && safety.recovery_prompt_eligible === true),
   progress: progressView(data.pattern_progress, d.loggedIn),
   homeProgressLink: highRisk ? "" : homeProgressLinkText(data.pattern_progress, d.loggedIn),
   homeAnchorEcho: highRisk ? "" : homeAnchorEchoText(),
   peer: cluster && d.peer ? { ...d.peer, text: peerText(data.peer_counts, cluster) } : d.peer,
   isHighRisk: highRisk, quietLock: Boolean(highRisk || d.grounding || d.confirmShow || (d.tempSet && d.tempValue >= HIGH_MIN)),
   ...(highRisk ? { card: null, workshopLink: null, grounding: false } : {}),
  });
  if (safety && safety.needs_confirmation === true && !d.confirmShow) this.openConfirm(safety.confirmation_card);
 },
 retryHomeData() { this.loadBootstrap(); },
 currentCluster() { const id = this.data.selectedClusterId; return id ? (this._clusters || []).find((i) => i.cluster_id === id) || null : null; },
 isHighRiskState() {
  const eng = safetyState && typeof safetyState.getEngineState === "function" ? safetyState.getEngineState() : null;
  const sup = safetyState && typeof safetyState.getSuppression === "function" ? safetyState.getSuppression() : null;
  return Boolean(this._highRiskActive || (eng && eng.current_tier === "high") || (sup && sup.scope === "global_72h_cooldown"));
 },
 resolveWorkshopLinkFor(cluster, grounding, stage = this.data.activeStage) {
  if (!cluster || grounding || this.data.confirmShow || this.data.quietLock || this.data.tempValue >= HIGH_MIN || this.isHighRiskState()) return null;
  const rec = (this._activeExpanded && this._activeExpanded.recommended_workshop) || cluster.recommended_workshop || null;
  const url = resolveTriageWorkshopUrl(rec, stage);
  return url && rec && rec.label ? { label: rec.label, url } : null;
 },
 resetTriageTransient() {
  this._triageRecorded = false; this._triageRecordedHigh = false; this._triageSubmission = null;
  if (this._recordTimer) { clearTimeout(this._recordTimer); this._recordTimer = null; }
  this._cardToken += 1; this._cardCycle = []; this._activeExpanded = null;
 },
 redirectHighRisk(ra) {
  this._highRiskActive = true;
  this.resetTriageTransient();
  this.setData({ isHighRisk: true, quietLock: true, customSceneInput: "", activeCustomSceneText: "", card: null, workshopLink: null, grounding: false, confirmShow: false });
  const sub = ra && ra.risk_subtype && ra.risk_subtype !== "none" ? ra.risk_subtype : "";
  navigateSafe(`/pages/emergency-guide/index${sub ? `?subtype=${encodeURIComponent(sub)}` : ""}`, { fallbackRedirect: true });
 },
 selectStage(e) {
  const stage = e.currentTarget.dataset.stage;
  if (!stage || stage === this.data.activeStage) return;
  const next = saveChildStage(stage).id;
  this.tapLight();
  this.resetTriageTransient();
  this.setData({ ...BASE_RESET_DATA, activeStage: next, flow: "pick", ...this.stageLists("", "", next), selectedClusterId: "", selectedClusterLabel: "" });
 },
 scrollToStep2() {
  if (typeof wx !== "undefined" && typeof wx.pageScrollTo === "function") {
   wx.pageScrollTo({ selector: "#home-step-2", duration: 240, fail: () => {} });
  }
 },
 selectCluster(e) {
  const d = this.data, id = e.currentTarget.dataset.id;
  if (!id || (id === d.selectedClusterId && !d.selectedExpandedId && !d.selectedSubScene && !d.activeCustomSceneText)) return;
  if (d.privacyNoticeVisible) this.acknowledgePrivacyNotice();
  this.resetTriageTransient();
  const picked = (this._clusters || []).find((i) => i.cluster_id === id);
  this.setData({ ...BASE_RESET_DATA, selectedClusterId: id, selectedClusterLabel: stageLabel(picked, d.activeStage), ...this.stageLists(id, "", d.activeStage), moreScenesOpen: false, flow: "temp" }, () => this.scrollToStep2());
 },
 toggleMoreScenes() { this.setData({ moreScenesOpen: !this.data.moreScenesOpen }); },
 selectExpandedScene(e) {
  const item = (this._expandedScenes || []).find((x) => x && x.id === e.currentTarget.dataset.id);
  const cluster = item && (this._clusters || []).find((c) => c.cluster_id === item.cluster_id);
  if (!item || !cluster) return;
  if (this.data.privacyNoticeVisible) this.acknowledgePrivacyNotice();
  this.resetTriageTransient();
  this._activeExpanded = item;
  this.setData({
   ...BASE_RESET_DATA, selectedClusterId: cluster.cluster_id, selectedClusterLabel: item.label,
   selectedExpandedId: item.id, ...this.stageLists(cluster.cluster_id, item.id, this.data.activeStage), moreScenesOpen: false, flow: "temp",
  }, () => this.scrollToStep2());
 },
 selectSubScene(e) {
  const text = String((e.currentTarget.dataset && e.currentTarget.dataset.text) || "").trim(), cluster = this.currentCluster();
  if (!text || !cluster) return;
  this._triageRecorded = false; this._triageRecordedHigh = false; this._triageSubmission = null;
  if (this._recordTimer) { clearTimeout(this._recordTimer); this._recordTimer = null; }
  this._activeExpanded = null;
  const d = this.data, nextSub = d.selectedSubScene === text ? "" : text;
  this.setData({
   selectedSubScene: nextSub, selectedExpandedId: "", activeCustomSceneText: "",
   selectedClusterLabel: nextSub || stageLabel(cluster, d.activeStage),
   expandedScenes: filterExpanded(this._expandedScenes, d.activeStage, ""),
  });
 },
 onCustomSceneInput(e) { this.setData({ customSceneInput: String((e && e.detail && e.detail.value) || "") }); },
 screenCustomRisk(text, clusterId, temperature) {
  let offline = null;
  try { offline = rules.evaluateOfflineRisk({ temperature, scene_cluster: clusterId, text }, { state: safetyState.getEngineState() }); } catch (e) { offline = null; }
  if (!offline) return "ok";
  if (offline.risk_tier === "high" || offline.risk_level === "high") { safetyState.applyRiskAssessment(offline); this.redirectHighRisk(offline); return "high"; }
  if (offline.needs_confirmation) {
   safetyState.applyRiskAssessment(offline); this.resetTriageTransient(); this.openConfirm(offline.confirmation_card);
   const cluster = (this._clusters || []).find((c) => c.cluster_id === clusterId) || (this._clusters || [])[0] || null;
   if (cluster) {
    const s = this.data.activeStage;
    this.setData({ ...BASE_RESET_DATA, selectedClusterId: cluster.cluster_id, selectedClusterLabel: stageLabel(cluster, s), ...this.stageLists(cluster.cluster_id, "", s), customSceneInput: "", moreScenesOpen: false });
    this.enterGrounding(cluster, true);
   } else this.setData({ customSceneInput: "", activeCustomSceneText: "", workshopLink: null });
   return "confirm";
  }
  return "ok";
 },
 activateCustomScene(label, clusterId, nextList) {
  const cs = this._clusters || [], cluster = cs.find((c) => c.cluster_id === clusterId) || cs.find((c) => c.cluster_id === "CL-07") || cs[0] || null;
  const cid = cluster ? cluster.cluster_id : clusterId;
  this.resetTriageTransient();
  this.setData({
   ...BASE_RESET_DATA, ...(nextList ? { customScenes: nextList } : {}), customSceneInput: "",
   selectedClusterId: cid, selectedClusterLabel: label, activeCustomSceneText: label,
   ...this.stageLists(cid, "", this.data.activeStage), moreScenesOpen: false, flow: cluster ? "temp" : "pick",
  }, () => { if (cluster) this.scrollToStep2(); });
 },
 onUseCustomScene() {
  const check = validateCustomScene(this.data.customSceneInput);
  if (!check.ok) { wx.showToast({ title: check.reason, icon: "none" }); return; }
  const cid = this.data.selectedClusterId || "CL-07";
  if (this.screenCustomRisk(check.text, cid, this.data.tempSet ? this.data.tempValue : 0) !== "ok") return;
  const nextList = saveCustomScene({ label: check.text, cluster_id: cid });
  if (!nextList) { wx.showToast({ title: "请用日常中文描述，不用填写编号", icon: "none" }); return; }
  this.tapLight();
  this.setData({ savedCustomSeal: check.text });
  this.activateCustomScene(check.text, cid, nextList);
  this.syncCustomScenesToCloud(nextList);
 },
 selectCustomScene(e) {
  const item = (this.data.customScenes || []).find((s) => s && s.id === e.currentTarget.dataset.id);
  const check = item && validateCustomScene(item.label);
  if (!check || !check.ok) return;
  const cid = item.cluster_id || "CL-07";
  if (this.screenCustomRisk(check.text, cid, this.data.tempSet ? this.data.tempValue : 0) !== "ok") return;
  this.activateCustomScene(check.text, cid, null);
 },
 async syncCustomScenesToCloud(nextList) {
  if (!isLoggedIn() || this._consentDeclined) return;
  if (readStorage(PRIVACY_NOTICE_KEY, "") !== PRIVACY_NOTICE_VERSION) return;
  const session = captureAuthSession();
  try {
   if (typeof api.listConsentRecords === "function") {
    const res = await api.listConsentRecords();
    if (this._disposed || !isCurrentAuthSession(session)) return;
    const latest = ((res && res.items) || []).filter((i) => i && i.consent_type === "service_data")
     .sort((a, b) => Number(b.event_version || 0) - Number(a.event_version || 0) || String(b.created_at || "").localeCompare(String(a.created_at || "")))[0];
    if (latest && !(latest.agreed === true || latest.agreed === 1)) { this._consentDeclined = true; return; }
   }
   let pushList = nextList;
   if (!loadCloudSyncMeta().state && typeof api.getPerfectionismState === "function") {
    const pulled = await pullPerfectionismCloudState(api);
    if (this._disposed || !isCurrentAuthSession(session)) return;
    const remote = pulled && pulled.state && Array.isArray(pulled.state.custom_scenes) ? pulled.state.custom_scenes : [];
    if (remote.length) { pushList = replaceCustomScenes([...nextList, ...remote]); this.setData({ customScenes: pushList }); }
   }
   if (this._disposed || !isCurrentAuthSession(session)) return;
   await patchPerfectionismCloudFields(api, { custom_scenes: pushList });
  } catch (e) {}
 },
 expandTriage() { this.setData({ triageCollapsed: false }); },
 collapseTriage() { if (this.data.flow === "card" && this.data.card) this.setData({ triageCollapsed: true }); },
 onTempChange(e) {
  const v = Math.max(0, Math.min(10, Math.round(Number(e.detail.value) || 0)));
  const q = v >= HIGH_MIN || this.isHighRiskState();
  this.setData({ tempValue: v, tempSet: true, quietLock: q, ...(q ? { workshopLink: null } : {}) });
 },
 onTempCommit(e) {
  const v = Math.max(0, Math.min(10, Math.round(Number(e.detail.value) || 0)));
  const q = v >= HIGH_MIN || this.isHighRiskState();
  this.setData({ tempValue: v, tempSet: true, quietLock: q, ...(q ? { workshopLink: null } : {}) });
  this.runTriage(v);
 },
 runTriage(temperature) {
  const cluster = this.currentCluster();
  if (!cluster) return;
  const route = cluster.routes_by_temperature[bandFor(temperature)] || {};
  let offline = null;
  try {
   offline = rules.evaluateOfflineRisk(
    { temperature, scene_cluster: cluster.cluster_id, text: this.data.activeCustomSceneText || "" },
    { state: safetyState.getEngineState() },
   );
   safetyState.applyRiskAssessment(offline);
  } catch (e) { offline = null; }
  if (offline && (offline.risk_tier === "high" || offline.risk_level === "high")) {
   this.redirectHighRisk(offline);
   return;
  }
  this.scheduleRecord(temperature);
  if ((offline && offline.needs_confirmation) || (cluster.cluster_id === "CL-07" && temperature >= HIGH_MIN)) {
   this.openConfirm(offline && offline.confirmation_card);
   this.enterGrounding(cluster, true);
   return;
  }
  if (temperature >= HIGH_MIN) { this.enterGrounding(cluster); return; }
  const expCard = this._activeExpanded && this._activeExpanded.card_id ? this._activeExpanded.card_id : "";
  this.showCard(expCard || route.primary_card_id, cluster, route, false);
 },
 scheduleRecord(temperature) {
  const isHigh = temperature >= HIGH_MIN;
  if (this._triageRecorded && !(isHigh && !this._triageRecordedHigh)) return;
  const session = captureAuthSession();
  if (this._recordTimer) clearTimeout(this._recordTimer);
  const clusterId = this.data.selectedClusterId, stage = this.data.activeStage || "all";
  this._recordTimer = setTimeout(() => {
   this._recordTimer = null;
   const esc = isHigh && !this._triageRecordedHigh;
   if (this._disposed || !isCurrentAuthSession(session) || clusterId !== this.data.selectedClusterId || (this._triageRecorded && !esc)) return;
   this._triageRecorded = true;
   if (isHigh) this._triageRecordedHigh = true;
   if (typeof api.trackProductEvent === "function") {
    api.trackProductEvent("triage_complete", { cluster_id: clusterId, temp_band: simpleBand(temperature), stage }).catch(() => {});
   }
  }, RECORD_DEBOUNCE_MS);
 },
 handleServerRisk(ra) {
  if (!ra || typeof ra !== "object" || this._disposed) return;
  safetyState.applyRiskAssessment(ra);
  if (ra.risk_tier === "high" || ra.risk_level === "high") {
   this._highRiskActive = true;
   this.setData({ isHighRisk: true, card: null, workshopLink: null, grounding: false });
   const sub = ra.risk_subtype && ra.risk_subtype !== "none" ? ra.risk_subtype : "";
   navigateSafe(`/pages/emergency-guide/index${sub ? `?subtype=${encodeURIComponent(sub)}` : ""}`, { fallbackRedirect: true });
   return;
  }
  if (ra.needs_confirmation && !this.data.confirmShow) {
   this.openConfirm(ra.confirmation_card);
   const c = this.currentCluster();
   if (c) this.enterGrounding(c, false, this.data.afterSet);
  }
 },
 openConfirm(card) { this.setData({ confirmShow: true, quietLock: true, confirmCard: card && Array.isArray(card.options) ? card : null, workshopLink: null }); },
 onSafetyConfirmResolve(e) {
  const detail = e.detail || {}, actionId = detail.action_id || "timeout_or_dismiss";
  this.setData({ confirmShow: false });
  let resolved = null;
  try { resolved = rules.resolveOfflineConfirmation(actionId, safetyState.getEngineState()); safetyState.applyRiskAssessment(resolved); } catch (err) { resolved = null; }
  if (isLoggedIn()) {
   api.confirmSafetyCard(actionId).then((res) => { const ra = res && (res.risk_assessment || res); if (ra && typeof ra === "object") safetyState.applyRiskAssessment(ra); }).catch(() => {});
  }
  if (actionId === "confirm_safety_help") {
   this._highRiskActive = true;
   const sub = detail.subtype || (resolved && resolved.risk_subtype !== "none" ? resolved.risk_subtype : "") || "H1_self_harm_parent";
   safetyState.applyRiskAssessment(resolved || { risk_tier: "high", risk_level: "high", risk_subtype: sub });
   this.setData({ isHighRisk: true, card: null, workshopLink: null, grounding: false });
   navigateSafe(`/pages/emergency-guide/index?subtype=${encodeURIComponent(sub)}`, { fallbackRedirect: true });
   return;
  }
  const c = this.currentCluster();
  if (c) this.enterGrounding(c, true);
 },
 enterGrounding(cluster, forceBody = false, preserveAfter = false) {
  const route = cluster.routes_by_temperature["8_to_10_high"] || {};
  this.showCard(forceBody ? triageBundle.grounding_fallback_card : (route.primary_card_id || triageBundle.grounding_fallback_card), cluster, route, true, preserveAfter);
 },
 buildCardCycle(primaryId, route, grounding) {
  const raw = grounding ? [primaryId, route && route.post_cool_card_id] : [primaryId, route && route.primary_card_id, route && route.backup_card_id];
  const out = [];
  raw.forEach((id) => { const c = String(id || "").trim(); if (c && !out.includes(c)) out.push(c); });
  return out;
 },
 swapLabelFor(cardId, route, grounding) {
  const cycle = this._cardCycle || [];
  if (cycle.length < 2) return "";
  const idx = cycle.indexOf(cardId);
  if (grounding) return idx === 0 ? "降温后看下一步" : "回到身体落地";
  return idx === cycle.length - 1 ? "换回上一张" : "换一张";
 },
 showCard(cardId, cluster, route, grounding, preserveAfter = false) {
  const id = cardId || triageBundle.grounding_fallback_card;
  this._route = route || {};
  this._cardCycle = this.buildCardCycle(id, this._route, grounding);
  const res = readStorage(scopedKey(RESONANCE_KEY), {});
  this.setData({
   flow: "card", triageCollapsed: true, quietLock: Boolean(grounding || this.data.tempValue >= HIGH_MIN || this.isHighRiskState()),
   selectedClusterLabel: this.data.selectedClusterLabel || stageLabel(cluster, this.data.activeStage),
   grounding, workshopLink: this.resolveWorkshopLinkFor(cluster, grounding, this.data.activeStage),
   peer: { text: peerText(this._bootstrap && this._bootstrap.peer_counts, cluster), resonated: Boolean(res && res[cluster.cluster_id] === todayKey()), busy: false },
   ...(preserveAfter ? {} : { afterValue: this.data.tempValue, afterSet: false, afterMessage: "" }),
  });
  this.loadCard(id, cluster);
 },
 loadCard(cardId, cluster) {
  const token = ++this._cardToken, route = this._route || {};
  const swapLabel = this.swapLabelFor(cardId, route, this.data.grounding), cached = this._cardCache[cardId];
  if (cached !== undefined) { this.setData({ card: cardView({ cardId, cluster, route, detail: cached, loading: false, swapLabel }) }); return; }
  const preview = (this._cardPreviews && this._cardPreviews[cardId]) || null;
  this.setData({ card: cardView({ cardId, cluster, route, detail: preview, loading: !preview, swapLabel }) });
  api.getCardDetail(cardId)
   .then((d) => { this._cardCache[cardId] = d && typeof d === "object" ? d : preview; })
   .catch(() => { this._cardCache[cardId] = preview; })
   .finally(() => { if (!this._disposed && token === this._cardToken) this.setData({ card: cardView({ cardId, cluster, route, detail: this._cardCache[cardId], loading: false, swapLabel }) }); });
 },
 onCardSwap() {
  const c = this.currentCluster(), cur = this.data.card && this.data.card.id, cycle = this._cardCycle || [];
  if (!c || !cur || cycle.length < 2) return;
  const target = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
  if (target && target !== cur) this.loadCard(target, c);
 },
 onOpenWorkshop(e) {
  if (this.data.grounding || this.data.quietLock || this.data.tempValue >= HIGH_MIN || this.data.confirmShow || this.isHighRiskState()) return;
  const url = (e && e.detail && e.detail.url) || (this.data.workshopLink && this.data.workshopLink.url);
  if (url) navigateSafe(url);
 },
 onCardDetail() { const id = this.data.card && this.data.card.id; if (id) navigateSafe(`/pages/task-detail/index?card_id=${encodeURIComponent(id)}&source=home`); },
 onResonate() {
  const c = this.currentCluster(), peer = this.data.peer;
  if (!c || !peer || peer.resonated || this._resonating) return;
  const session = captureAuthSession(), cid = c.cluster_id;
  this._resonating = true;
  const map = { ...readStorage(scopedKey(RESONANCE_KEY), {}), [cid]: todayKey() };
  writeStorage(scopedKey(RESONANCE_KEY), map);
  this.setData({ peer: { ...peer, resonated: true, busy: true } });
  api.postPeerResonance(cid).catch(() => null).then(() => {
   if (this._disposed || !isCurrentAuthSession(session) || this.data.selectedClusterId !== cid || !this.data.peer) return;
   const lit = Object.keys(map).length;
   this.setData({ "peer.busy": false });
   wx.showToast({ title: lit > 1 ? `你已在 ${lit} 个画面点过“我也是”` : "收到，你不是一个人", icon: "none" });
  }).finally(() => { this._resonating = false; });
 },
 onAfterChange(e) {
  const v = Math.max(0, Math.min(10, Math.round(Number(e.detail.value) || 0)));
  const q = v >= HIGH_MIN || this.data.grounding || this.isHighRiskState();
  this.setData({ afterValue: v, afterSet: true, quietLock: q, ...(q ? { workshopLink: null } : {}) });
 },
 onRecordAfter(e) {
  const d = this.data;
  if (d.saving) return;
  const after = Math.max(0, Math.min(10, Math.round(Number(e.detail.value) || 0))), before = d.tempValue, cluster = this.currentCluster();
  const afterLbl = after === 0 ? "0 分平静" : `${after} 分`;
  const message = after < before ? `从 ${before} 分降到 ${afterLbl}，这 3 分钟没有白做。`
   : after > before ? "比刚才更紧了一点，先别硬撑，可以再跟一轮呼吸，或点上方的紧急求助。" : (after === 0 ? "此刻保持 0 分平静，停下来照顾自己很好。" : "分数没变也没关系，你已经停下来照顾了自己。");
  const session = captureAuthSession(), loggedIn = isLoggedIn();
  const recLabel = (!loggedIn && d.activeCustomSceneText) ? sanitizedSceneLabel(cluster && cluster.button_label) : sanitizedSceneLabel(d.selectedClusterLabel);
  const cid = cluster ? cluster.cluster_id : "";
  const cardId = (d.card && d.card.id) || "three_second_pause";
  const existingGuest = !loggedIn ? pendingRecords().find((p) => p && p.owner_id === null && p.cluster_id === cid && p.card_id === cardId) : null;
  const localRecord = {
   client_id: (existingGuest && existingGuest.client_id) || clientId(), owner_id: session.userId || null, cluster_id: cid,
   card_id: cardId, before, after, at: Date.now(), sync_stage: "checkin",
   reflection: `${recLabel || (cluster && cluster.button_label) || "此刻微动作"}：从 ${before} 分到 ${after} 分`,
   ...(recLabel ? { scene_label: recLabel } : {}),
  };
  const savedLocally = this.saveLocalRecord(localRecord);
  this.setData({ afterValue: after, afterSet: true, afterMessage: message });
  if (typeof api.trackProductEvent === "function") {
   api.trackProductEvent("micro_practice_done", {
    source: "home_micro", ...(cid ? { cluster_id: cid } : {}), card_id: cardId, delta_bucket: deltaBucketFor(before, after),
   }).catch(() => {});
  }
  if (after >= HIGH_MIN && cluster && !d.grounding) this.enterGrounding(cluster, false, true);
  if (!loggedIn) {
   this.setData({ afterMessage: `${message} ${savedLocally ? "这次先记在手机上，登录后会自动补传并计入 3/7 次模式图谱进度。" : "手机暂存失败，请稍后重新记录。"}` });
   return;
  }
  this.setData({ saving: true });
  this.persistLocalRecord(localRecord, session)
   .then((synced) => { if (synced && !this._disposed && isCurrentAuthSession(session)) { this.setData({ saving: false, afterMessage: message }); this.loadBootstrap({ syncPending: false }); } })
   .catch((error) => {
    const retained = this.saveLocalRecord(localRecord);
    if (this._disposed || !isCurrentAuthSession(session)) return;
    const declined = error && (error.code === "consent_declined" || error.code === "consent_required");
    if (declined) this._consentDeclined = true;
    const reason = declined ? "尚未同意数据说明" : "因网络暂未同步";
    this.setData({ saving: false, afterMessage: `${message} 本次练习记录${reason}，${retained ? "已暂存在本机稍后自动补传。" : "本机暂存也未成功，请稍后重新记录。"}` });
    this.loadBootstrap({ syncPending: false });
   });
 },
 saveLocalRecord(record) {
  const next = pendingRecords().filter((p) => (p.client_id ? p.client_id !== record.client_id : p.at !== record.at));
  return writeStorage(LOCAL_RECORDS_KEY, next.concat([record]));
 },
 onReminderToggle(e) {
  const on = Boolean(e.detail && e.detail.value);
  writeStorage(scopedKey(REMINDER_KEY), on ? { enabled: true, set_at: Date.now(), remind_after: Date.now() + 22 * HOUR_MS } : { enabled: false });
  this.setData({ reminderOn: on });
  if (!on) { wx.showToast({ title: "已关闭这次提醒", icon: "none" }); return; }
  if (typeof api.trackProductEvent === "function") {
   api.trackProductEvent("retention_hook_set", { hook_type: "wechat_reminder", source: "home_micro" }).catch(() => {});
  }
  const localTip = () => wx.showToast({ title: "下次打开小程序时提醒", icon: "none" });
  if (!isLoggedIn() || typeof api.getNotificationConfig !== "function" || typeof wx.requestSubscribeMessage !== "function") {
   localTip();
   return;
  }
  api.getNotificationConfig()
   .then((cfg) => {
    const tmplId = cfg && cfg.available && cfg.template_id ? String(cfg.template_id) : "";
    if (!tmplId) { localTip(); return; }
    wx.requestSubscribeMessage({
     tmplIds: [tmplId],
     success: (res) => {
      const dec = res && res[tmplId] === "accept" ? "accept" : "reject";
      if (typeof api.saveNotificationConsent === "function") api.saveNotificationConsent({ template_id: tmplId, decision: dec }).catch(() => {});
      wx.showToast({ title: dec === "accept" ? "好，明天此时轻轻提醒你一次" : "下次打开小程序时提醒", icon: "none" });
     },
     fail: localTip,
    });
   })
   .catch(localTip);
 },
 dismissReminderNotice() { this.setData({ reminderNoticeVisible: false }); },
 onResumeNormal() {
  if (this.data.recoveryBusy) return;
  if (!isLoggedIn()) {
   const resumed = safetyState.resumeNormalPractice();
   if (resumed) this._highRiskActive = false;
   this.setData({ recoveryVisible: !resumed, isHighRisk: this.isHighRiskState() });
   return;
  }
  this.setData({ recoveryBusy: true });
  api.resumeSafetyNormal()
   .then(() => {
    safetyState.resumeNormalPractice(); this._highRiskActive = false;
    if (this._disposed) return;
    this.setData({ recoveryVisible: false, recoveryBusy: false, isHighRisk: false });
    this.loadBootstrap();
   })
   .catch((error) => {
    if (this._disposed) return;
    this.setData({ recoveryBusy: false });
    wx.showToast({ title: (error && error.message) || "暂时没能恢复，请稍后再试", icon: "none" });
   });
 },
 openPrivacyNotice() { navigateSafe("/subpackages/tools/pages/settings-detail/index?type=privacy"); },
 acknowledgePrivacyNotice() {
  if (typeof acceptLocalNotice === "function") acceptLocalNotice();
  else writeStorage(PRIVACY_NOTICE_KEY, PRIVACY_NOTICE_VERSION);
  this.setData({ privacyNoticeVisible: false });
 },
 onLoginClaim() { navigateSafe("/subpackages/tools/pages/login/index?redirect=%2Fpages%2Fhome%2Findex"); },
 openAnchorPlan() { if (this.isHighRiskState()) { this.openEmergencyGuide(); return; } navigateSafe("/subpackages/tools/pages/personalized-plan/index?tab=rhythm"); },
 openEmergencyGuide() { navigateSafe("/pages/emergency-guide/index", { fallbackRedirect: true }); },
 openEmergencyResources() { navigateSafe("/pages/emergency-resources/index", { fallbackRedirect: true }); },
 openWeeklyReport() { navigateSafe("/pages/weekly-report/index?tab=pattern"); },
 openDailyTool(e) { if (this.isHighRiskState()) { this.openEmergencyGuide(); return; } const u = e.currentTarget.dataset.url; if (u) navigateSafe(u); },
 openHomeSpecialty(e) { if (this.isHighRiskState()) { this.openEmergencyGuide(); return; } navigateSafe((e.currentTarget.dataset && e.currentTarget.dataset.url) || (this.data.homeSpecialtyCard && this.data.homeSpecialtyCard.url) || PROGRAM_LIST_URL); },
 openSpecialtyHall() { if (this.isHighRiskState()) { this.openEmergencyGuide(); return; } navigateSafe(PROGRAM_LIST_URL); },
});
