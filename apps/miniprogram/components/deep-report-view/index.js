// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
const { wrapText, drawAndExportLongImage } = require("../../utils/longImage");
const { buildPeriodCurvePoints, drawThermometerRibbon } = require("../../utils/thermometer-curve");
const safetyState = require("../../utils/safetyState");

const WIN_OPTS = [{ days: 7, label: "近 7 天" }, { days: 30, label: "近 30 天" }, { days: 90, label: "近 90 天" }];
const SEC_L = {
  period_series: "每日起伏与情绪轨迹", hourly_drain_profile: "一日耗电时段分布", pattern_map: "个人养育压力模式图谱",
  scene_time: "高频耗电时段与触发画面", scene_words: "不同场景常出现的感受词", scene_cards: "各场景练完微卡的温度变化",
  worksheet_compare: "同一份测评的前后对照", vs_previous: "与上一个周期对照", own_words: "你写下的原话回看",
};
const SLOTS = [["morning", "早晨 6–9"], ["daytime", "白天 9–17"], ["evening", "傍晚 17–20"], ["night", "晚上 20–23"], ["late_night", "深夜 23–6"]];
const SMAP = SLOTS.reduce((m, [k, l]) => { m[k] = l; return m; }, {});
const FAC = { "LF-A": "高标准苛责与评价压力", "LF-B": "催促控制与节律拉扯", "LF-C": "情绪压抑与冲动爆发", "LF-D": "精力透支与分工负荷", "LF-E": "冲突冷战与修复空间" };
const CODE_RE = /\b(?:LF-[A-E]|CL-0[1-7]|PBA|SCS|PRFQ|RSCA|HPLP|SA-\d+|K-\d{2,3}|E-\d{2,3}|L[0-3])\b[：:\s\u00b7-]*/g;
const DIRTY = "情绪温度计记录", CLEAN = "日常温度快记";
const nDays = (v) => (+v === 7 || +v === 30 || +v === 90 ? +v : 30);
const isN = (v) => v != null && v !== "" && typeof v !== "boolean" && Number.isFinite(+v);
const n0 = (v) => (+v || 0);
const clean = (v = "") => String(v || "").replace(CODE_RE, "").replace(/情绪温度计记录/g, CLEAN).replace(/\u00b7/g, " ").replace(/\s{2,}/g, " ").trim();
const cScene = (v = "", fb = "日常养育") => { const s = clean(v); return !s ? fb : s === DIRTY ? CLEAN : s; };
const dirty = (v) => String(v || "").trim() === DIRTY;
const md = (s) => { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[2]}月${+m[3]}日` : String(s || ""); };
const sd = (s) => { const m = String(s || "").match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${+m[1]}/${+m[2]}` : String(s || ""); };
const dropTxt = (it) => { const c = n0(it.practice_count ?? it.count), d = isN(it.median_drop) ? +it.median_drop : 0; return d > 0 ? `中位降 ${d} 分（${c} 次）` : d < 0 ? `中位升 ${Math.abs(d)} 分（${c} 次）` : `中位变化不大（${c} 次）`; };

function buildProgress(p, win) {
  if (!p || typeof p !== "object") return null;
  const days = nDays(p.window_days || win), c = Math.max(0, n0(p.record_count)), th = +p.threshold || (days === 7 ? 1 : 3);
  const init = +p.initial_threshold || 3, deep = Math.max(init, +p.deepened_threshold || 7), raw = String(p.unlock_stage || "");
  const stage = (raw === "deepened" || c >= deep) ? "deepened" : (raw === "initial_preview" || raw === "initial" || c >= init) ? "initial_preview" : (raw === "quick_trend" || (days === 7 && c >= 1)) ? "quick_trend" : "locked";
  let headline = days === 7 ? "近 7 天暂无有效记录，记满 1 次即可先看每日趋势与时段分布。" : `近 ${days} 天已累计 ${c} 次有效记录，再记 ${Math.max(0, th - c)} 次即可点亮初版模式图谱。`;
  let badge = `${c}/${th} 次点亮`;
  if (stage === "deepened") { headline = `近 ${days} 天已累计 ${c} 次有效记录，深化版模式图谱已就绪。`; badge = "深化版已就绪"; }
  else if (stage === "initial_preview") { headline = `近 ${days} 天已累计 ${c} 次有效记录，初版图谱已点亮，再记 ${Math.max(0, deep - c)} 次升级深化版。`; badge = "初版已点亮"; }
  else if (stage === "quick_trend") { headline = `近 7 天已累计 ${c} 次有效记录，已可先看每日趋势与时段分布，满 ${init} 次点亮五维结构。`; badge = `速览可用 ${c}/${init}`; }
  return { days, count: c, threshold: th, stage, pct: Math.min(100, Math.round((c / deep) * 100)), mark: Math.round((init / deep) * 1000) / 10, headline, badge };
}

function buildPeriod(ps, fb) {
  if (!ps || !ps.available || !Array.isArray(ps.days) || !ps.days.length) return { pOk: false, pDays: [], cPts: [], cells: [], cMode: "month", defIdx: -1 };
  const days = nDays(ps.window_days || fb), mode = days === 7 ? "week" : days === 90 ? "quarter" : "month", cols = mode === "quarter" ? 13 : 7;
  let def = -1;
  const pDays = ps.days.map((d, i) => {
    const m = isN(d.median_intensity) ? +d.median_intensity : null, cnt = n0(d.count), has = cnt > 0 || m !== null;
    if (has) def = i;
    return {
      idx: i, date: String(d.date || ""), dLbl: md(d.date),
      sLbl: mode === "week" ? sd(d.date) : String(+String(d.date || "").slice(8, 10) || i + 1),
      count: cnt, median: m, has, tone: !has || m === null ? "empty" : m === 0 ? "zero" : m <= 3 ? "calm" : m <= 6 ? "mid" : "high",
      iTxt: m === null ? "未记录" : m === 0 ? "0 分平静" : `中位 ${m} / 10`,
      scene: d.top_scene ? cScene(d.top_scene, "") : "",
      previews: (Array.isArray(d.records_preview) ? d.records_preview : []).slice(0, 3).map((p, k) => ({
        k: `${i}-${k}`, scene: cScene(p.scene, CLEAN),
        iTxt: isN(p.intensity) ? (+p.intensity === 0 ? "0 分平静" : `${+p.intensity} 分`) : "",
        slot: SMAP[p.slot] ? SMAP[p.slot].split(" ")[0] : "", summary: clean(p.summary),
      })),
    };
  });
  const cells = pDays.map((d) => ({
    k: d.date || `d-${d.idx}`, idx: d.idx, pad: false, has: d.has, tone: d.tone,
    lbl: mode === "quarter" ? "" : d.sLbl, sc: mode === "week" && d.median !== null ? `${d.median}` : "", aria: `${d.date} ${d.iTxt}`,
  }));
  for (let p = 0, pads = (cols - (pDays.length % cols)) % cols; p < pads; p += 1) cells.push({ k: `p-${p}`, idx: -1, pad: true, has: false, tone: "pad", lbl: "", sc: "", aria: "" });
  return { pOk: true, pDays, cPts: buildPeriodCurvePoints(ps.days, days), cells, cMode: mode, defIdx: def };
}

function buildHourly(prof) {
  if (!prof || !prof.available || !Array.isArray(prof.slots) || !prof.slots.length) return [];
  const by = {}; prof.slots.forEach((s) => { if (s && s.slot) by[s.slot] = s; });
  const rows = SLOTS.map(([k, lbl]) => {
    const r = by[k] || {};
    return { k, lbl, cnt: n0(r.count), score: isN(r.drain_score) ? Math.max(0, +r.drain_score) : 0, med: isN(r.median_intensity) ? +r.median_intensity : null, scene: r.top_scene ? cScene(r.top_scene, "") : "" };
  });
  const mx = Math.max(1, ...rows.map((r) => r.score));
  const peak = Math.max(0, ...rows.map((r) => r.score));
  const topKey = (rows.find((r) => r.cnt > 0 && peak > 0 && r.score === peak) || rows.find((r) => r.cnt > 0) || {}).k || "";
  return rows.map((r) => ({
    k: r.k, lbl: r.lbl, shortLbl: r.lbl.split(" ")[0], cnt: r.cnt, scene: r.scene, safeScene: r.scene.slice(0, 16), isTop: Boolean(topKey && r.k === topKey),
    tone: !r.cnt ? "empty" : r.med !== null && r.med >= 7 ? "high" : r.med !== null && r.med >= 4 ? "mid" : "calm",
    bw: !r.cnt ? 0 : !r.score ? 4 : Math.max(6, Math.min(100, Math.round((r.score / mx) * 100))),
    meta: r.cnt ? `${r.cnt} 次，${r.med === null ? "暂无记录" : r.med === 0 ? "中位 0 分平静" : `中位 ${r.med} 分`}` : "暂无记录",
  }));
}

function buildFactors(pm, pc, win) {
  const hasP = Boolean(pc && pc.available), byC = {}, byL = {};
  if (hasP && Array.isArray(pc.factor_deltas)) pc.factor_deltas.forEach((d) => { if (d) { if (d.code) byC[d.code] = d; if (d.label) byL[clean(d.label)] = d; } });
  const raw = (pm && Array.isArray(pm.five_factor_profile)) ? pm.five_factor_profile : [];
  const fOk = Boolean(pm && pm.five_factor_available !== false && raw.length && raw.some((x) => x && x.available !== false));
  const fac = fOk ? raw.map((it, i) => {
    const lbl = clean(it.label) || FAC[it.code] || "日常压力维度", dr = (it.code && byC[it.code]) || byL[lbl] || null;
    const pct = Math.max(0, Math.min(100, Math.round(dr && isN(dr.current_pct) ? +dr.current_pct : n0(it.relative_share) * 100)));
    const prev = dr && isN(dr.previous_pct) ? Math.max(0, Math.min(100, Math.round(+dr.previous_pct))) : null;
    const dp = dr && isN(dr.delta_pct) ? Math.round(+dr.delta_pct) : null;
    return {
      k: `f-${i}`, lbl, pct, bw: pct === 0 ? 0 : Math.max(4, pct), tone: pct >= 28 ? "high" : pct >= 16 ? "mid" : "low",
      hasP: prev !== null, pLeft: prev !== null ? Math.min(98, Math.max(0, prev)) : 0, pLbl: prev !== null ? `上期 ${prev}%` : "",
      dTxt: dp === null ? "" : !dp ? "持平" : dp < 0 ? `${dp} 百分点` : `+${dp} 百分点`,
      dTone: dp === null || !dp ? "flat" : dp < 0 ? "down" : "up",
    };
  }) : [];
  let cmpTxt = "", cmpTone = "flat";
  if (hasP) {
    const d = nDays(pc.window_days || win);
    if (isN(pc.median_delta)) {
      const v = +pc.median_delta; cmpTone = v < 0 ? "down" : v > 0 ? "up" : "flat";
      cmpTxt = !v ? `较上一个 ${d} 天整体情绪中位持平` : v < 0 ? `较上一个 ${d} 天整体情绪中位降 ${Math.abs(v)} 分` : `较上一个 ${d} 天整体情绪中位升 ${v} 分`;
    } else cmpTxt = `已叠加上一个 ${d} 天虚线对照`;
  }
  return { fOk, fWhy: clean((pm && pm.five_factor_reason) || "有效记录满 3 条后点亮五维结构，避免单次波动以偏概全。"), fac, cmpOk: hasP, cmpTxt, cmpTone };
}

function buildReflection(sum, pm) {
  const s = sum && typeof sum === "object" ? sum : {};
  const rawC = Array.isArray(s.top_effective_cards) && s.top_effective_cards.length ? s.top_effective_cards : ((pm && pm.protective_strengths && pm.protective_strengths.top_cooling_cards) || []);
  const cards = rawC.slice(0, 3).map((it, i) => ({ k: `c-${it.card_id || i}`, id: String(it.card_id || ""), title: clean(it.title || "降温微动作卡"), drop: dropTxt(it) }));
  const ws = [], add = (k, title, txt, tag = "已沉淀", w = k) => ws.push({ k, w, title, tag, txt });
  if (s.pie_shift && s.pie_shift.available) {
    const p = s.pie_shift;
    add("pie", "自我价值饼图", p.snapshot_count >= 2 ? `已存 ${p.snapshot_count} 次快照，从「${clean(p.earliest_summary)}」转向「${clean(p.latest_summary)}」` : `当前与理想重心：${clean(p.earliest_summary)} → ${clean(p.latest_summary)}`, "已留快照");
  }
  if (s.experiment_evidence && s.experiment_evidence.available) {
    const e = s.experiment_evidence, d = isN(e.avg_severity_drop) ? (+e.avg_severity_drop > 0 ? `，担忧度平均降 ${e.avg_severity_drop} 分` : +e.avg_severity_drop < 0 ? `，担忧度平均升 ${Math.abs(e.avg_severity_drop)} 分` : "，担忧度整体持平") : "";
    add("experiment", "微瑕小实验", `已完成 ${n0(e.completed_count)} 次${n0(e.pending_count) ? `，待补记 ${e.pending_count} 次` : ""}${d}`, "实测留痕");
  }
  if (s.referee_volume_trend && s.referee_volume_trend.available) {
    const r = s.referee_volume_trend;
    add("referee", "内在裁判调音台", `已改写 ${n0(r.count)} 次${isN(r.latest_volume) ? `，最近音量 ${r.latest_volume} / 10` : ""}${isN(r.avg_volume) ? `（均值 ${r.avg_volume}）` : ""}${r.latest_reply ? `。最近回应：${clean(r.latest_reply)}` : ""}`, "已调音量");
  }
  if (s.rule_summary && s.rule_summary.available) {
    const u = s.rule_summary;
    add("rule", "规则松动与三层拆解", `共记录 ${n0(u.total_count)} 次（弹性指引 ${n0(u.guide_count)} 次，三层拆解 ${n0(u.error_layer_count)} 次）${u.latest_guide ? `。最近指引：${clean(u.latest_guide)}` : ""}`, "已松规条");
  }
  if (s.bedtime_summary && s.bedtime_summary.available) {
    const b = s.bedtime_summary, st = Array.isArray(b.recent_steady_things) && b.recent_steady_things.length ? `。近晚稳住的事：${clean(b.recent_steady_things[0])}` : "";
    add("bedtime", "睡前合上今天", `已合上 ${n0(b.total_count)} 晚（收进抽屉 ${n0(b.drawer_put_count)} 次，次晨核对 ${n0(b.morning_checked_count)} 次）${st}`, "已合今天");
  }
  if (s.prevention_summary && s.prevention_summary.available) {
    const pv = s.prevention_summary;
    if (n0(pv.comparison_count)) add("compare", "刷群降温断比较", `已记录 ${pv.comparison_count} 次${isN(pv.comparison_avg_drop) ? `，平均降温 ${pv.comparison_avg_drop} 分` : ""}`, "已断比较");
    if (n0(pv.handoff_count)) add("handoff", "低风险放手分工", `已约定 ${pv.handoff_count} 次，守住底线或得空休息 ${n0(pv.handoff_worked_count)} 次`, "已留分工");
    if (!n0(pv.comparison_count) && !n0(pv.handoff_count) && n0(pv.total_count)) add("compare", "刷群降温断比较", `已记录 ${pv.total_count} 次`, "已沉淀");
  }
  if (s.repair_summary && s.repair_summary.available) {
    const rp = s.repair_summary;
    add("repair", "失控后温和修复", `已记录 ${n0(rp.total_count)} 次修复（暖意或止责 ${n0(rp.warmth_count)} 次）${rp.latest_sentence ? `。最近一句：${clean(rp.latest_sentence)}` : ""}`, "已做修复");
  }
  const sc0 = s.self_check_diff, ea = sc0 && sc0.available ? (sc0.eased_tiles || []).map(clean).filter(Boolean) : [];
  const nw = sc0 && sc0.available ? (sc0.new_tiles || []).map(clean).filter(Boolean) : [];
  const st = sc0 && sc0.available ? (sc0.steady_tiles || []).map(clean).filter(Boolean) : [];
  const sc = (ea.length || nw.length || st.length) ? { ok: true, eaTxt: ea.join("、"), nwTxt: nw.join("、"), stTxt: st.join("、") } : null;
  const ald = s.assessment_longitudinal_diff;
  const scales = ald && ald.available && Array.isArray(ald.scales) ? ald.scales.map((it, i) => ({
    k: `sc-${it.worksheet_id || i}`, title: clean(it.scale_title || "支持性量表"),
    score: `${it.previous_score} → ${it.latest_score}`, meta: `间隔 ${it.days_apart} 天，${clean(it.direction_label)}`,
    tone: +it.delta < 0 ? "down" : +it.delta > 0 ? "up" : "flat",
  })) : [];
  const well = ((pm && pm.protective_strengths && pm.protective_strengths.already_doing_well) || []).map(clean).filter(Boolean);
  return { cards, ws, sc, scales, well, refOk: Boolean(cards.length || ws.length || sc || scales.length || well.length) };
}

function buildView(report, win) {
  if (!report || typeof report !== "object" || (!report.sections && !report.pattern_map)) return null;
  const days = nDays(report.window_days || (report.window && report.window.days) || win), sec = report.sections || {}, pm = report.pattern_map || null;
  const hSlots = buildHourly(report.hourly_drain_profile);
  const rD = (pm && Array.isArray(pm.top_drain_windows)) ? pm.top_drain_windows : [], kD = rD.filter((w) => w && !dirty(w.scene));
  const dWins = (kD.length ? kD : rD).map((it, i) => ({ k: `dw-${i}`, scene: cScene(it.scene || it.cluster_label, "高频互动场景"), slot: SMAP[it.slot] || clean(it.slot_label), cnt: n0(it.count), med: isN(it.median_intensity) ? +it.median_intensity : "-" }));
  const rW = (sec.scene_words && Array.isArray(sec.scene_words.items)) ? sec.scene_words.items : [], kW = rW.filter((w) => w && !dirty(w.scene));
  const sw = (kW.length ? kW : rW).map((it, i) => ({
    k: `sw-${i}`, scene: cScene(it.scene, "其他"),
    emo: Array.isArray(it.top_emotions) && it.top_emotions.length ? it.top_emotions.map(clean).filter(Boolean).join("、") : "暂无高频词",
    med: isN(it.median_intensity) ? (+it.median_intensity === 0 ? "温度中位 0 分平静" : `温度中位 ${it.median_intensity} 分`) : "",
  }));
  const rt = (pm && pm.two_week_micro_route) || {}, byS = (sec.own_words && sec.own_words.by_scene) || {};
  const ow = Object.keys(byS).map((k) => ({ scene: cScene(k, "日常养育"), lines: (Array.isArray(byS[k]) ? byS[k] : []).map(clean).filter(Boolean) })).filter((g) => g.lines.length);
  return {
    id: report.id || "", days, winTxt: report.window ? `${report.window.start} 至 ${report.window.end}` : "",
    perm: Boolean(report.permanently_readable || report.unlocked_by_order_id),
    sup: Boolean(report.safety && report.safety.show_support_first),
    supMsg: clean((sec.support && sec.support.message) || "这份记录里有需要优先照顾自己的信号。先联系身边可信赖的人、当地紧急服务或线下专业机构；图谱可以以后再看。"),
    ...buildPeriod(report.period_series, days), hSlots, hOk: hSlots.length > 0, dWins,
    swOk: Boolean(sec.scene_words && sec.scene_words.available && sw.length), sw,
    ...buildFactors(pm, report.previous_period_comparison, days), ...buildReflection(report.workshop_reflection_summary, pm),
    w1: rt.week_1 ? { f: clean(rt.week_1.focus_factor_label || "第 1 周优先缓和方向"), a: clean(rt.week_1.micro_action) } : null,
    w2: rt.week_2 ? { f: clean(rt.week_2.focus_factor_label || "第 2 周巩固与修复"), a: clean(rt.week_2.micro_action) } : null,
    rNote: clean(rt.note), owOk: Boolean(sec.own_words && sec.own_words.available && ow.length), ow,
  };
}

function nav(url, fb = false) {
  if (!url || typeof wx === "undefined" || typeof wx.navigateTo !== "function") return;
  wx.navigateTo({ url, fail: () => (fb && wx.redirectTo ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" }) }) : wx.showToast && wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" })) });
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    preview: { type: Object, value: null }, report: { type: Object, value: null },
    historySnapshots: { type: Array, value: [] }, generating: { type: Boolean, value: false },
    windowDays: { type: Number, value: 30 }, highRisk: { type: Boolean, value: false }, historyBlocked: { type: Boolean, value: false },
  },
  data: {
    winOpts: WIN_OPTS, isSupportFirst: false, rv: null, pp: null, pSecs: [],
    selIdx: -1, selDay: null, commSup: false, shH: 1400, exporting: false,
  },
  lifetimes: {
    attached() {
      this._detached = false; this._drawToken = 0; this._coords = []; this.syncState();
      this.unsubscribeSafety = safetyState.subscribe(() => { if (!this._detached) this.setData({ commSup: this.isCommSup() }); });
    },
    ready() { if (!this.data.isSupportFirst) this.drawTrendCanvas(); },
    detached() {
      this._detached = true; this._drawToken = (this._drawToken || 0) + 1; this._coords = [];
      if (this.unsubscribeSafety) this.unsubscribeSafety();
      this.unsubscribeSafety = null;
    },
  },
  observers: { "preview, report, windowDays, highRisk, historyBlocked"() { this.syncState(); } },
  methods: {
    isCommSup() { const p = this.data.preview; return safetyState.isCommerceSuppressed() || Boolean(p && p.commerce_suppression && p.commerce_suppression.suppressed); },
    _q() { return typeof this.createSelectorQuery === "function" ? this.createSelectorQuery() : (typeof wx !== "undefined" && wx.createSelectorQuery ? wx.createSelectorQuery().in(this) : null); },
    syncState() {
      const p = this.data.preview, days = nDays(this.data.windowDays), rv = buildView(this.data.report, days), pp = buildProgress(p, days);
      const lbs = (p && p.section_labels) || {}, pSecs = (p && Array.isArray(p.sections_available) ? p.sections_available : []).map((k) => ({ k, lbl: clean(lbs[k] || SEC_L[k] || k) }));
      const sup = Boolean(this.data.highRisk || (rv && rv.sup) || (p && p.show_support_first));
      if (sup) { this._drawToken = (this._drawToken || 0) + 1; this._coords = []; }
      const selIdx = !sup && rv && rv.pOk ? rv.defIdx : -1;
      this.setData({
        isSupportFirst: sup, rv, pp, pSecs, selIdx,
        selDay: selIdx >= 0 ? rv.pDays[selIdx] : null, commSup: this.isCommSup(),
      }, () => { if (!sup && rv && rv.pOk) this.drawTrendCanvas(); });
    },
    drawTrendCanvas() {
      const token = (this._drawToken = (this._drawToken || 0) + 1), v = this.data.rv;
      if (this._detached || this.data.isSupportFirst || !v || !v.pOk || !v.cPts.length) { this._coords = []; return; }
      const q = this._q(); if (!q) return;
      q.select("#deepTrendCanvas").fields({ node: true, size: true, rect: true }).exec((res) => {
        const e = res && res[0];
        if (this._detached || token !== this._drawToken || this.data.isSupportFirst || !e || !e.node) return;
        try {
          const w = e.width || 300, h = e.height || 148, info = wx.getWindowInfo ? wx.getWindowInfo() : (wx.getSystemInfoSync ? wx.getSystemInfoSync() : null);
          const dpr = Number(info && info.pixelRatio) > 0 ? Number(info.pixelRatio) : 2;
          e.node.width = Math.round(w * dpr); e.node.height = Math.round(h * dpr);
          const ctx = e.node.getContext("2d"); if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          this._rect = { left: e.left || 0, width: w, height: h };
          const idx = this.data.selIdx, sc = idx >= 0 ? (v.cMode === "quarter" ? Math.floor(idx / 3) : idx) : -1;
          this._coords = drawThermometerRibbon(ctx, w, h, v.cPts, sc);
        } catch (err) {}
      });
    },
    selectPeriodDay(raw) {
      const v = this.data.rv, idx = Number(raw);
      if (this._detached || this.data.isSupportFirst || !v || !v.pOk || !Number.isInteger(idx) || idx < 0 || idx >= v.pDays.length) return;
      const day = v.pDays[idx];
      if (day && day.has) this.setData({ selIdx: idx, selDay: day }, () => this.drawTrendCanvas());
    },
    onTapCalendarDay(e) { if (!this.data.isSupportFirst) this.selectPeriodDay(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.dayIndex); },
    onTapTrendCanvas(e) {
      if (this._detached || this.data.isSupportFirst) return;
      const cs = this._coords || []; if (!cs.length) return;
      const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || {};
      const rx = Number(e.detail && e.detail.x !== undefined ? e.detail.x : t.clientX); if (!Number.isFinite(rx)) return;
      const pick = (r) => {
        const lx = r ? rx - (r.left || 0) : rx; let best = cs[0];
        for (let i = 1; i < cs.length; i += 1) if (Math.abs(lx - cs[i].x) < Math.abs(lx - best.x)) best = cs[i];
        if (best && best.point) this.selectPeriodDay(best.point.primaryDayIndex !== undefined ? best.point.primaryDayIndex : best.index);
      };
      const q = this._q(); if (q) q.select("#deepTrendCanvas").boundingClientRect((r) => pick(r || this._rect)).exec(); else pick(this._rect);
    },
    onSelectWindow(e) { if (!this.data.isSupportFirst) { const d = nDays(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.days); if (d !== nDays(this.data.windowDays)) this.triggerEvent("changewindow", { windowDays: d }); } },
    onPurchase() { const p = this.data.preview; if (!this.data.isSupportFirst && !this.data.commSup && !safetyState.isCommerceSuppressed() && !(p && (p.show_support_first || p.commerce_enabled === false))) this.triggerEvent("purchase", { source: "deep_report" }); },
    onGenerate() { if (!this.data.isSupportFirst) this.triggerEvent("generate"); },
    onSelectSnapshot(e) { if (!this.data.isSupportFirst && !this.data.historyBlocked && e.currentTarget.dataset.id) this.triggerEvent("selectsnapshot", { id: e.currentTarget.dataset.id }); },
    onOpenPlan() { if (!this.data.isSupportFirst) { this.triggerEvent("openplan"); nav("/subpackages/tools/pages/personalized-plan/index?tab=rhythm"); } },
    onPrefillSlotAnchor(e) {
      if (this.data.isSupportFirst) return;
      const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
      const slot = SMAP[ds.slot] ? ds.slot : "", scene = clean(ds.scene || "").slice(0, 16);
      if (!slot) { this.onOpenPlan(); return; }
      const qs = [`prefill_slot=${encodeURIComponent(slot)}`];
      if (scene) qs.push(`prefill_scene=${encodeURIComponent(scene)}`);
      nav(`/subpackages/tools/pages/personalized-plan/index?${qs.join("&")}`);
    },
    onOpenDiary() { if (!this.data.isSupportFirst) nav("/pages/diary-form/index"); },
    onOpenThermometer() { if (!this.data.isSupportFirst) nav("/pages/thermometer/index"); },
    onOpenCard(e) { const id = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.cardId) || ""); if (!this.data.isSupportFirst && id) nav(`/pages/task-detail/index?card_id=${encodeURIComponent(id)}`); },
    onOpenWorkshop(e) { if (!this.data.isSupportFirst) { const w = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.workshop) || ""); nav(`/subpackages/workshops/pages/workshop-hub/index${w ? `?workshop=${encodeURIComponent(w)}&tier=l3` : ""}`); } },
    onOpenSelfCheck() { if (!this.data.isSupportFirst) nav("/subpackages/ta/pages/therapeutic-assessment-issue/index?mode=self_check"); },
    onOpenAssessmentHistory() { if (!this.data.isSupportFirst) nav("/subpackages/tools/pages/assessment-history/index"); },
    onExportImage() {
      const v = this.data.rv;
      if (!v || this.data.exporting || this._detached || this.data.isSupportFirst) return;
      const blocks = [];
      if (v.hOk) {
        const act = v.hSlots.filter((s) => s.cnt > 0);
        if (act.length) blocks.push({ title: "一日耗电时段分布", lines: act.flatMap((s) => wrapText(`${s.lbl}：${s.meta}${s.scene ? `（${s.scene}）` : ""}`, 28)) });
      } else if (v.dWins.length) blocks.push({ title: "高频耗电时段", lines: v.dWins.flatMap((w) => wrapText(`${w.scene}（${w.slot}）：${w.cnt} 次，中位 ${w.med} 分`, 28)) });
      if (v.fOk && v.fac.length) blocks.push({ title: "五维养育压力结构", lines: v.fac.map((f) => `${f.lbl}：${f.pct}%${f.dTxt ? `（${f.dTxt}）` : ""}`) });
      if (v.cards.length) blocks.push({ title: "我家实测管用的卡", lines: v.cards.flatMap((c) => wrapText(`${c.title}：${c.drop}`, 28)) });
      if (v.w1 && v.w1.a) blocks.push({ kind: "practice", title: "未来 2 周极轻微调建议", lines: wrapText(`第 1 周：${v.w1.a}`, 28) });
      if (!blocks.length) blocks.push({ title: "个人养育压力模式图谱", lines: ["当前记录已保存，可继续按自己的节奏补充。"] });
      drawAndExportLongImage({
        context: this, canvasId: "deepReportShareCanvas", headerKicker: "心安处｜个人养育压力模式图谱",
        title: `近 ${v.days} 天压力模式图谱`, subtitle: v.winTxt, blocks, footnote: "日常情绪观察与自我回看手账，不替代医学诊断或心理治疗",
        onHeight: (shH, done) => { if (!this._detached && !this.data.isSupportFirst) this.setData({ shH, exporting: true }, done); },
        onSuccess: () => { if (!this._detached) { this.setData({ exporting: false }); this.triggerEvent("exportimage"); } },
        onFail: () => { if (!this._detached) { this.setData({ exporting: false }); wx.showToast && wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" }); } },
      });
    },
    onOpenSupport() { nav("/pages/emergency-guide/index", true); },
  },
});
