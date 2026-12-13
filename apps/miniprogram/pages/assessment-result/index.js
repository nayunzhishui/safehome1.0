const { captureAuthSession, isCurrentAuthSession } = require("../../utils/authGuard");
const { createSafeHomeApi } = require("../../services/api");
const { formatLocalDateParts } = require("../../utils/chart");
const { buildDimensionVisualization } = require("../../utils/assessment-dimension-visualization");
const { buildEmotionInsightsView } = require("../../utils/emotion-insights-view");
const { fetchScaleExplainer } = require("../../utils/companionGuides");
const { getUiThemeClass } = require("../../utils/uiTheme");
const safetyState = require("../../utils/safetyState");
const { resolveSpecialtyBridge } = require("../../utils/specialtyRegistry");

const api = createSafeHomeApi();
const safeDecode = (raw) => { try { return raw ? decodeURIComponent(String(raw)) : ""; } catch (e) { return String(raw || ""); } };
const vibe = () => { try { wx.vibrateShort && wx.vibrateShort({ type: "light" }); } catch (e) {} };
const writeStore = (k, v) => { try { wx.setStorageSync(k, v); } catch (e) {} };
const delStore = (k) => { try { wx.removeStorageSync(k); } catch (e) {} };
const nav = (url, { fallbackRedirect = false, fallbackToast = "页面暂时未能打开，请稍后再试" } = {}) => wx.navigateTo && wx.navigateTo({
  url,
  fail: () => (fallbackRedirect && wx.redirectTo
    ? wx.redirectTo({ url, fail: () => wx.showToast && wx.showToast({ title: fallbackToast, icon: "none" }) })
    : wx.showToast && wx.showToast({ title: fallbackToast, icon: "none" })),
});
const switchTabSafe = (url) => wx.switchTab && wx.switchTab({ url, fail: () => wx.showToast && wx.showToast({ title: "页面切换失败，请稍后再试", icon: "none" }) });

const C = { ink: "#173C43", muted: "#536E73", primary: "#23666E", fill: "rgba(35,102,110,0.16)", line: "#E7E1D6", soft: "#E2F0ED", bg: "#FFFDF9" };
const REC_KEY = "safehome:latestTrainingRecommendation";
const PLAN_KEY = "safehome:threeDayLightPlan";
const estW = (t, sz) => String(t || "").split("").reduce((s, ch) => s + (ch.charCodeAt(0) > 0x2e7f ? sz : sz * 0.56), 0);
const parseJson = (v, fb) => { if (!v) return fb; if (typeof v === "object") return v; try { return JSON.parse(v); } catch (e) { return fb; } };
const fmtNum = (v) => { const n = Number(v); return !Number.isFinite(n) ? (v == null ? "" : String(v)) : (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10)); };
const methodText = (m) => (String(m || "sum") === "sum" ? "合计" : String(m || "").includes("mean") ? "均值" : "得分");
const shortMD = (v) => formatLocalDateParts(v).mdText;
const fmtDelta = (v) => { const n = Number(v); if (!Number.isFinite(n)) return ""; if (Math.abs(n) < 0.05) return "持平"; const r = Math.round(n * 10) / 10; return r > 0 ? `+${r}` : `${r}`; };
const CODE_RE = /\b(?:K-\d{2,3}|CL-0[1-7]|LF-[A-E]|L[0-3])\b[：:\s-]*/g;
const cleanCopy = (raw) => String(raw || "").replace(CODE_RE, "").replace(/\s{2,}/g, " ").trim();

function buildProfileSummary(result) {
  if (!result || result.category !== "学生画像") return null;
  const sc = parseJson(result.scores_json, {});
  const rl = sc.risk_level || "low";
  const ids = rl === "high" || sc.allow_auto_feedback === false ? [] : sc.recommended_card_ids || [];
  return {
    profileName: sc.profile_name || "阶段性支持画像", profileCode: sc.profile_code || "",
    confidenceText: sc.confidence != null ? `${Math.round(Number(sc.confidence) * 100)}%` : "暂未计算",
    riskLevel: rl, riskLevelText: { low: "普通关注", medium: "建议人工关注", high: "优先现实支持" }[rl] || rl,
    requiresReview: !!sc.requires_review, allowAutoFeedback: sc.allow_auto_feedback !== false,
    canOpenRecommendedCards: rl !== "high" && sc.allow_auto_feedback !== false && ids.length > 0,
    dimensions: sc.dimensions || [], supportiveExplanation: sc.supportive_explanation || "",
    strengthNote: sc.strength_note || "", smallStep: sc.small_step || "", boundaryNotice: sc.boundary_notice || "",
    recommendedCardIds: ids, recommendedCardsText: ids.length ? "已为你准备练习建议" : "暂无普通训练卡推荐",
  };
}

function buildScaleDimensions(result, profileSummary) {
  if (profileSummary || !result) return [];
  const sc = parseJson(result.scores_json, {});
  const guides = {};
  ((result.dimension_guides && result.dimension_guides.items) || []).forEach((g) => { if (g && g.key) guides[g.key] = g; });
  return (Array.isArray(sc.dimensions) ? sc.dimensions : []).filter((d) => d && (d.label || d.key)).map((d) => {
    const g = guides[d.key] || {};
    return {
      key: d.key || d.label, label: d.label || d.key, score: d.score, itemCount: d.item_count,
      scoreMethod: d.score_method || "sum", scoreRange: d.score_range || null,
      definition: g.definition || "", band: g.band || "", bandLabel: g.band_label || "", hint: g.hint || "", composite: Boolean(g.composite),
    };
  });
}

const bandTag = (it) => (it.bandLabel || (!it.hasComparableRange ? "" : it.positionPercent >= 67 ? "偏高区间" : it.positionPercent <= 33 ? "偏低区间" : "中间区间"));
const decorateDim = (it) => {
  const mt = methodText(it.scoreMethod);
  const ct = it.itemCount != null ? `${it.itemCount} 题${mt}` : mt;
  return {
    ...it, scoreText: fmtNum(it.score), maxText: it.hasComparableRange ? `/ ${fmtNum(it.maxScore)}` : "",
    compactRangeText: it.hasComparableRange ? `量尺 ${fmtNum(it.minScore)}–${fmtNum(it.maxScore)} / ${ct} / 位置 ${it.positionPercent}%` : "保留原始得分",
    bandTag: bandTag(it), plainHint: !it.bandLabel,
  };
};
const decorateViz = (v) => (v ? { ...v, dimensions: (v.dimensions || []).map(decorateDim), composites: (v.composites || []).map(decorateDim) } : v);

function buildResultMeta(result, ws) {
  if (!result) return "";
  const p = formatLocalDateParts(result.created_at);
  const parts = [];
  if (p.ym) parts.push(`${p.monthText}${Number(p.dayNum)}日${p.timeText ? ` ${p.timeText}` : ""}`);
  const ans = parseJson(result.answers_json, null);
  const qn = (ws && Array.isArray(ws.questions) && ws.questions.length) || (Array.isArray(result.answers) && result.answers.length) || (Array.isArray(ans) && ans.length) || 0;
  if (qn) parts.push(`${qn} 题`);
  return parts.join(" / ");
}

function buildCoreObs({ profilePosition, profileSummary, scaleVisualization, resultSummaryText }) {
  if (profilePosition && profilePosition.profileName) {
    return cleanCopy(profilePosition.explanation ? `本次更贴近「${profilePosition.profileName}」：${String(profilePosition.explanation).slice(0, 68)}` : `本次作答更贴近「${profilePosition.profileName}」参考位置，可结合下方维度继续观察。`);
  }
  if (profileSummary && profileSummary.profileName) {
    return cleanCopy(profileSummary.supportiveExplanation ? String(profileSummary.supportiveExplanation).slice(0, 72) : `当前阶段性线索偏向「${profileSummary.profileName}」，可先选一件轻量练习试一试。`);
  }
  if (resultSummaryText) return cleanCopy(String(resultSummaryText)).slice(0, 80);
  const dims = (scaleVisualization && scaleVisualization.dimensions) || [];
  if (dims.length) {
    const hi = dims.filter((d) => d.hasComparableRange && d.positionPercent >= 67).map((d) => d.label);
    const lo = dims.filter((d) => d.hasComparableRange && d.positionPercent <= 33).map((d) => d.label);
    if (hi.length && lo.length) return `「${hi.slice(0, 2).join("、")}」处于偏高区间，「${lo.slice(0, 2).join("、")}」偏低，点击各维度可看具体观察提示。`;
    if (hi.length) return `「${hi.slice(0, 2).join("、")}」处于量尺偏高区间，可点开对应维度查看观察线索。`;
    if (lo.length) return `「${lo.slice(0, 2).join("、")}」处于量尺偏低区间，可点开对应维度查看观察线索。`;
    return "各维度整体落在中间区间，可点开下方维度查看每一项的细看说明。";
  }
  return "本次观察已保存，可过一段时间再测一次，对照自己的变化。";
}

function buildHistoryCompare(hp, currentId) {
  if (!hp || !Array.isArray(hp.points) || hp.points.length < 2) return null;
  const pts = hp.points;
  const useTot = pts.every((p) => typeof p.total_score === "number" && Number.isFinite(p.total_score));
  const series = pts.map((p, i) => {
    let val = useTot ? Number(p.total_score) : null;
    if (val === null && Array.isArray(p.dimensions) && p.dimensions.length) {
      const nums = p.dimensions.map((d) => Number(d.score)).filter(Number.isFinite);
      if (nums.length) val = Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
    }
    return {
      id: p.id, dateLabel: shortMD(p.created_at), value: val, isCurrent: p.id === currentId,
      comparableToPrevious: i === 0 ? false : p.comparable_to_previous !== false,
    };
  }).filter((p) => p.value !== null);
  const latest = pts[pts.length - 1], ld = hp.latest_delta || null;
  const hasLatestDelta = Boolean(ld && (typeof ld.total_delta === "number" || (ld.dimension_deltas && Object.keys(ld.dimension_deltas).length)));
  const latestIncompatible = !hasLatestDelta && (hp.latest_delta === null || (latest && latest.comparable_to_previous === false) || hp.comparable_pairs === 0);
  let deltaBadge = "";
  if (latestIncompatible) deltaBadge = "跨版本并列参考";
  else if (ld && typeof ld.total_delta === "number") deltaBadge = `较上次 ${fmtDelta(ld.total_delta)}`;
  else if (ld && ld.dimension_deltas && Object.keys(ld.dimension_deltas).length) deltaBadge = `共 ${Object.keys(ld.dimension_deltas).length} 项维度可对照`;
  const latestIncomparableNote = latestIncompatible ? "最近两次作答口径或版本不同，仅并列展示，不直接计算较上次变化。" : "";
  const dd = (ld && ld.dimension_deltas) || {};
  const count = hp.count || pts.length;
  const dimensionDeltas = ((latest && latest.dimensions) || []).slice(0, 6).map((d) => {
    const k = String(d.key || d.label || "");
    const deltaText = dd[k] !== undefined ? fmtDelta(dd[k]) : (!hasLatestDelta ? "跨版本不直接比较" : (count >= 2 ? "暂无对照" : "首次记录"));
    return { key: k, label: d.label || k, scoreText: fmtNum(d.score), deltaText };
  });
  return { count, comparablePairs: hp.comparable_pairs || 0, hasLatestDelta, latestIncomparableNote, deltaBadge, series, hasSeries: series.length >= 2, dimensionDeltas };
}

function buildSourceNotice(ws, ps) {
  const content = ps
    ? "本结果来自项目版学生支持性画像规则，仅用于自我观察与讨论参考，不构成临床诊断或固定标签。"
    : ((ws && ws.result_disclaimer) || "本结果仅用于自我观察和后续练习参考，不替代心理咨询、医学诊断、危机干预或法律判断。");
  return { title: ps ? "学生支持性画像" : "支持性测评边界说明", content, reviewNote: (ws && ws.review_note) || "" };
}

function buildUnifiedBoundary(sn) {
  const parts = [];
  if (sn && sn.content) parts.push(String(sn.content).trim());
  if (sn && sn.reviewNote && !(parts[0] && parts[0].includes(sn.reviewNote))) parts.push(String(sn.reviewNote).trim());
  parts.push("本次结果只是一次阶段性观察记录，可以过一段时间再测一次看看有没有变化。");
  return parts.join(" ");
}

function buildRiskSummary(result) {
  const risk = result && parseJson(result.scores_json, {}).risk;
  if (!risk || risk.risk_level === "low") return null;
  const hi = risk.risk_level === "high";
  return {
    riskLevel: risk.risk_level,
    title: hi ? "优先现实支持" : "建议人工关注",
    text: risk.participant_message || (hi
      ? "本次填写中出现需要优先关注的安全线索，系统不生成普通训练建议。请优先联系现实中的可信成年人、学校老师、专业机构或当地紧急服务。"
      : "本次填写中出现建议人工关注的线索。结果仅用于分流和复核，不构成风险评估结论。"),
  };
}

const normPos = (v, min, max, inv = false) => (min === max ? 50 : (inv ? 100 - (10 + ((v - min) / (max - min)) * 80) : 10 + ((v - min) / (max - min)) * 80));
const compactLabel = (label) => {
  const t = String(label || "").trim();
  const p = t.match(/^(?:\d+[a-z]?\s*[.、，,．]?\s*)+/);
  if (p) { const n = p[0].match(/\d+[a-z]?/g); return `题${n[n.length - 1]}`; }
  return t.slice(0, 10);
};
function clarityText(pos, interp) {
  const st = interp.status || pos.interpretation_status;
  if (st === "outlier") return "样本范围外";
  if (st === "low_confidence") return "较低，暂不归纳";
  if (st === "pending_approval") return "整理核对中";
  const p = Number(pos.posterior ?? pos.confidence);
  if (!Number.isFinite(p)) return "仅作参考";
  const [hi, mid] = String(pos.assignment_version || "").startsWith("euclidean") ? [0.4, 0.25] : [0.8, 0.6];
  return p >= hi ? "较高" : p >= mid ? "中等" : "较低";
}

function buildProfilePositionSummary(pl) {
  if (!pl || pl.available === false || !pl.position) return null;
  const pos = pl.position, interp = pl.interpretation || {};
  const usable = interp.can_use_interpretation !== false && pos.can_use_interpretation !== false;
  const clusters = Array.isArray(pl.clusters) ? pl.clusters : [];
  const sel = clusters.find((c) => Number(c.cluster_id) === Number(pos.cluster_id));
  const dRows = (pl.radar_support && Array.isArray(pl.radar_support.dimensions)) ? pl.radar_support.dimensions : [];
  const dimRadar = sel && sel.dimension_z && dRows.length >= 3
    ? dRows.filter((d) => typeof sel.dimension_z[d.code] === "number").sort((a, b) => Math.abs(sel.dimension_z[b.code]) - Math.abs(sel.dimension_z[a.code])).slice(0, 6).map((d, i) => ({
      id: d.code, label: compactLabel(d.label || d.code), axisLabel: String(i + 1), zScore: Number(sel.dimension_z[d.code]), value: Math.max(0.08, Math.min(1, (Number(sel.dimension_z[d.code]) + 2) / 4)),
    })) : [];
  const radarFeatures = dimRadar.length >= 3 ? dimRadar : (Array.isArray(pl.feature_profile) ? pl.feature_profile : []).filter((it) => it && typeof it.z_score === "number")
    .map((it) => ({ ...it, wz: it.reverse_scored ? -Number(it.z_score) : Number(it.z_score) }))
    .sort((a, b) => Math.abs(b.wz) - Math.abs(a.wz)).slice(0, 6)
    .map((it, i) => ({ id: it.feature_id, label: compactLabel(it.label || it.feature_id), axisLabel: String(i + 1), zScore: it.wz, value: Math.max(0.08, Math.min(1, (it.wz + 2) / 4)) }));
  const split = Math.ceil(radarFeatures.length / 2);
  const coords = clusters.map((c) => c.pca_centroid || {}).concat([{ pc1: pos.pc1, pc2: pos.pc2 }]).filter((it) => typeof it.pc1 === "number" && typeof it.pc2 === "number");
  const xs = coords.map((it) => it.pc1), ys = coords.map((it) => it.pc2);
  const minX = xs.length ? Math.min(...xs) : 0, maxX = xs.length ? Math.max(...xs) : 0;
  const minY = ys.length ? Math.min(...ys) : 0, maxY = ys.length ? Math.max(...ys) : 0;
  const clusterPoints = coords.length ? clusters.filter((c) => c.pca_centroid && typeof c.pca_centroid.pc1 === "number" && typeof c.pca_centroid.pc2 === "number").map((c, i) => {
    const l = normPos(c.pca_centroid.pc1, minX, maxX), t = normPos(c.pca_centroid.pc2, minY, maxY, true);
    return { ...c, label: c.display_name || `画像${Number(c.cluster_id) + 1}`, axisLabel: String(i + 1), xPercent: l, yPercent: t };
  }) : [];
  const hasU = coords.length && typeof pos.pc1 === "number" && typeof pos.pc2 === "number";
  return {
    nCasesText: pl.n_cases ? `${pl.n_cases} 份既往样本` : "",
    profileName: pos.display_name || pos.profile_name || "阶段性画像位置",
    confidenceText: clarityText(pos, interp), canUseInterpretation: usable,
    visualizationState: interp.status && interp.status !== "usable" ? interp.status : "data",
    reliabilityText: usable ? "" : interp.message || "本次结果只作为位置参考，不做明确画像解释。",
    explanation: pl.explanation || "", boundaryNotice: pl.boundary_notice || "",
    featureText: pl.feature_summary && pl.feature_summary.total_features ? `${pl.feature_summary.answered_features}/${pl.feature_summary.total_features} 个题项用于定位` : "",
    clusterPoints, userPoint: hasU ? { xPercent: normPos(pos.pc1, minX, maxX), yPercent: normPos(pos.pc2, minY, maxY, true) } : null,
    radarFeatures, radarLegendColumns: [radarFeatures.slice(0, split), radarFeatures.slice(split)].filter((col) => col.length),
    radarCaption: dimRadar.length >= 3 ? "轮廓显示这一画像组在各维度上的特点，与既往样本平均水平比较。" : "轮廓显示你这次在差异最大的几道题上的作答，与既往样本平均水平比较；越靠外表示越认同该题的说法。",
    strengthNote: pl.strength_note || "", smallStep: pl.small_step || "",
    suggestedQuestions: pl.suggested_assessment_questions || [], projectTasks: pl.recommended_project_tasks || [],
  };
}

function isRecommendationBlocked(result, ps) {
  if (ps && !ps.allowAutoFeedback) return true;
  const sc = parseJson(result && result.scores_json, {});
  const risk = (result && (result.risk || result.risk_assessment)) || (sc && sc.risk);
  if (risk && (risk.risk_level === "high" || risk.risk_tier === "high" || risk.allow_recommended_training_cards === false)) return true;
  if (result && (result.risk_level === "high" || result.recommendation_blocked === true || result.allow_training_recommendation === false)) return true;
  const snap = (result && (result.content_snapshot || parseJson(result.content_snapshot_json, {}))) || {};
  const rec = snap && snap.recommendation && typeof snap.recommendation === "object" ? snap.recommendation : null;
  if (rec && (rec.allowed === false || rec.blocked === true || rec.suppressed === true)) return true;
  if (rec && Array.isArray(rec.rules) && rec.rules.length === 0) return true;
  if (result && Array.isArray(result.training_recommendation_rules) && result.training_recommendation_rules.length === 0 && (result.allow_training_recommendation === false || result.snapshot_projection_notice || rec)) return true;
  return false;
}

function buildTrainingRec(ws, ps, cardsPl, result) {
  if (isRecommendationBlocked(result, ps)) return null;
  const snap = (result && (result.content_snapshot || parseJson(result.content_snapshot_json, {}))) || {};
  const rec = snap && snap.recommendation && typeof snap.recommendation === "object" ? snap.recommendation : null;
  let rules;
  if (rec && Array.isArray(rec.rules)) rules = rec.rules;
  else if (result && Array.isArray(result.training_recommendation_rules)) rules = result.training_recommendation_rules;
  else {
    const wsRules = (ws && Array.isArray(ws.training_recommendation_rules)) ? ws.training_recommendation_rules : [];
    rules = wsRules.filter((r) => !(r.trigger_condition || {}).dimension);
  }
  const rule = rules.find((r) => { const c = r.trigger_condition || {}; return !(c.profile_code && ps && ps.profileCode) || c.profile_code === ps.profileCode; });
  if (!rule) return null;
  const cmap = {}, rmap = {};
  ((cardsPl && cardsPl.items) || []).forEach((c) => { cmap[c.id] = c; });
  (rule.card_roles || []).forEach((it) => { if (it && it.card_id) rmap[it.card_id] = it.role || ""; });
  const recommendedCards = (rule.recommended_card_ids || []).slice(0, 3).map((id, i) => {
    const c = cmap[id] || {};
    const title = cleanCopy(c.user_facing_title || c.title) || `练习卡 ${i + 1}`;
    return { id, title, purpose: cleanCopy(c.purpose || ""), role: cleanCopy(rmap[id] || "推荐练习") };
  });
  if (!recommendedCards.length) return null;
  return {
    reason: cleanCopy(rule.reason || ""), todaySuggestion: cleanCopy(rule.today_suggestion || ""),
    longTermSuggestion: cleanCopy(rule.long_term_suggestion || ""), boundaryNotice: cleanCopy(rule.boundary_notice || ""),
    recommendedCards, cardIds: recommendedCards.map((c) => c.id),
  };
}

function cacheRec(rec) {
  if (!rec || !rec.cardIds || !rec.cardIds.length) return;
  const now = new Date().toISOString();
  writeStore(REC_KEY, { sourceType: "assessment", sourceTitle: "测一测结果推荐", reason: rec.reason, todaySuggestion: rec.todaySuggestion, longTermSuggestion: rec.longTermSuggestion, boundaryNotice: rec.boundaryNotice, cardIds: rec.cardIds, cards: rec.recommendedCards, updatedAt: now });
  if (rec.longTermSuggestion && rec.recommendedCards.length) {
    const cards = rec.recommendedCards;
    writeStore(PLAN_KEY, {
      sourceType: "assessment", sourceTitle: "测一测 3 天轻量计划", longTermSuggestion: rec.longTermSuggestion,
      boundaryNotice: rec.boundaryNotice || "3 天轻量计划只作为支持性练习建议，不构成诊断或治疗方案。",
      days: [0, 1, 2].map((i) => {
        const c = cards[i] || cards[cards.length - 1];
        return { day: i + 1, title: `第 ${i + 1} 天`, cardId: c.id, cardTitle: c.title, role: c.role || ["今日练习", "备用练习", "长期练习"][i], purpose: c.purpose, suggestion: i === 0 ? (rec.todaySuggestion || "先完成一张最轻量的练习卡。") : i === 1 ? "延续昨天的观察，换一张备用练习卡试一次。" : "回到长期方向，只保留一个最容易坚持的小动作。" };
      }),
      updatedAt: now,
    });
  }
}

Page({
  onShow() {
    this._hidden = false;
    this.setData({ uiThemeClass: getUiThemeClass() });
    if (this._readSession && !isCurrentAuthSession(this._readSession)) {
      this.setData({ result: null, worksheet: null, profileSummary: null, profilePosition: null, exploratoryAnalysis: null, scaleDimensions: [], scaleVisualization: null, historyCompare: null, expandedDimMap: {}, coreObservation: "", unifiedBoundaryText: "", trainingRecommendation: null, recommendationBlocked: false, riskSummary: null, highRisk: false, nextSteps: [], sourceNotice: null, totalScoreText: "", recommendedCardsText: "", guideStrip: null, specialtyBridge: null });
      this.loadResult();
    } else if (this.data.loading && this._readSession) this.loadResult();
  },
  onHide() { this._hidden = true; },
  onUnload() { this._consentDisposed = true; this._hidden = true; },
  data: {
    uiThemeClass: getUiThemeClass(),
    resultId: "", worksheetId: "", effectiveWorksheetId: "", result: null, worksheet: null, loading: true, errorMessage: "",
    resultMetaText: "", coreObservation: "", unifiedBoundaryText: "", totalScoreText: "", recommendedCardsText: "",
    profileSummary: null, sourceNotice: null, trainingRecommendation: null, recommendationBlocked: false, scaleDimensions: [], scaleVisualization: null,
    expandedDimMap: {}, historyCompare: null, riskSummary: null, highRisk: false, nextSteps: [], profilePosition: null, exploratoryAnalysis: null, guideStrip: null, specialtyBridge: null,
  },
  onLoad(options = {}) {
    this._consentDisposed = false;
    this.setData({
      uiThemeClass: getUiThemeClass(),
      resultId: safeDecode((options && options.id) || ""),
      worksheetId: safeDecode((options && options.worksheet_id) || ""),
    });
    this.loadResult();
  },
  onReady() { this.drawProfilePositionCharts(); this.drawScaleDimensionChart(); this.drawHistoryTrendChart(); },
  toggleDimension(e) {
    const k = String((e.currentTarget.dataset && e.currentTarget.dataset.key) || "");
    if (!k) return;
    vibe();
    this.setData({ [`expandedDimMap.${k}`]: !(this.data.expandedDimMap && this.data.expandedDimMap[k]) });
  },
  async loadResult() {
    const s = captureAuthSession();
    this._readSession = s;
    const reqId = this._reqId = (this._reqId || 0) + 1;
    const ok = () => !this._hidden && !this._consentDisposed && reqId === this._reqId && isCurrentAuthSession(s);
    this.setData({ loading: true, errorMessage: "" });
    try {
      const [result, worksheet, cards, expPl, initGuide] = await Promise.all([
        api.getAssessmentResult(this.data.resultId),
        this.data.worksheetId ? api.getAssessment(this.data.worksheetId).catch(() => null) : Promise.resolve(null),
        api.listCards().catch(() => ({ items: [] })),
        api.getAssessmentExploratoryAnalysis(this.data.resultId).catch(() => null),
        this.data.worksheetId ? fetchScaleExplainer(api, this.data.worksheetId, "result").catch(() => null) : Promise.resolve(null),
      ]);
      if (!ok()) return;
      const wid = this.data.worksheetId || (result && result.worksheet_id) || (worksheet && worksheet.id) || "";
      const [rawGuide, histPl] = await Promise.all([
        initGuide || (wid ? fetchScaleExplainer(api, wid, "result").catch(() => null) : Promise.resolve(null)),
        wid ? api.getAssessmentResultsHistory(wid).catch(() => (result && result.history) || null) : Promise.resolve((result && result.history) || null),
      ]);
      const guideStrip = rawGuide && rawGuide.courseUrl ? rawGuide : null;
      if (!ok()) return;
      const profileSummary = buildProfileSummary(result);
      const riskSummary = buildRiskSummary(result);
      const highRisk = Boolean(
        (riskSummary && riskSummary.riskLevel === "high")
        || (profileSummary && profileSummary.riskLevel === "high")
        || (result && (result.risk_level === "high" || (result.risk_assessment && (result.risk_assessment.risk_tier === "high" || result.risk_assessment.risk_level === "high")))),
      );
      let profilePosition = null;
      if (result && !profileSummary && !highRisk) {
        const posPl = await api.getAssessmentProfilePosition(result.id).catch(() => null);
        if (!ok()) return;
        profilePosition = buildProfilePositionSummary(posPl);
      }
      const scaleDimensions = buildScaleDimensions(result, profileSummary);
      const scaleVisualization = decorateViz(buildDimensionVisualization(scaleDimensions, worksheet));
      const sourceNotice = buildSourceNotice(worksheet, profileSummary);
      if (highRisk) safetyState.applyRiskAssessment((result && result.risk_assessment) || { risk_tier: "high" });
      else if (result && result.risk_assessment) safetyState.applyRiskAssessment(result.risk_assessment);
      const recommendationBlocked = Boolean(highRisk || isRecommendationBlocked(result, profileSummary));
      const trainingRecommendation = highRisk ? null : buildTrainingRec(worksheet, profileSummary, cards, result);
      if (highRisk || recommendationBlocked || (profileSummary && !profileSummary.allowAutoFeedback)) { delStore(REC_KEY); delStore(PLAN_KEY); }
      else cacheRec(trainingRecommendation);
      const resultSummaryText = !profileSummary && result && result.result_summary ? cleanCopy(String(result.result_summary)) : "";
      const historyCompare = highRisk ? null : buildHistoryCompare(histPl || (result && result.history), result && result.id);
      const bridgeRiskLevel = highRisk
        ? "high"
        : String(
            (riskSummary && riskSummary.riskLevel)
            || (profileSummary && profileSummary.riskLevel)
            || (result && result.risk_assessment && (result.risk_assessment.risk_tier || result.risk_assessment.risk_level))
            || "low"
          );
      const primaryDimension = Array.isArray(scaleDimensions) && scaleDimensions.length
        ? (scaleDimensions[0].label || scaleDimensions[0].key || "")
        : "";
      const specialtyBridge = highRisk
        ? null
        : resolveSpecialtyBridge({
            source: "assessment",
            worksheetId: wid,
            dimension: primaryDimension,
            riskLevel: bridgeRiskLevel,
          });
      this.setData({
        result, worksheet, effectiveWorksheetId: wid, resultMetaText: buildResultMeta(result, worksheet),
        coreObservation: highRisk ? "" : buildCoreObs({ profilePosition, profileSummary, scaleVisualization, resultSummaryText }),
        unifiedBoundaryText: buildUnifiedBoundary(sourceNotice), loading: false,
        totalScoreText: result && result.total_score != null ? `${result.total_score}` : "本工作表不自动计分",
        recommendedCardsText: profileSummary ? profileSummary.recommendedCardsText : (trainingRecommendation ? "已为你准备练习建议" : "暂无固定推荐"),
        profileSummary, scaleDimensions, scaleVisualization, expandedDimMap: {}, historyCompare, resultSummaryText,
        sourceNotice, trainingRecommendation, recommendationBlocked, riskSummary, highRisk, nextSteps: [],
        profilePosition: highRisk ? null : profilePosition,
        exploratoryAnalysis: highRisk ? null : buildEmotionInsightsView(expPl),
        guideStrip: highRisk ? null : guideStrip, specialtyBridge,
      }, () => { this.drawProfilePositionCharts(); this.drawScaleDimensionChart(); this.drawHistoryTrendChart(); });
    } catch (e) {
      if (ok()) this.setData({ loading: false, errorMessage: e.message || "结果暂时没能读取，请检查网络后再试一次。" });
    }
  },
  drawProfilePositionCharts() {
    const pp = this.data.profilePosition;
    if (!pp) return;
    this.drawPositionCanvas(pp);
    this.drawRadarCanvas(pp);
  },
  withCanvas2D(sel, fb, draw) {
    if (this._consentDisposed || this._hidden || !wx.createSelectorQuery) return;
    wx.createSelectorQuery().in(this).select(sel).fields({ node: true, size: true }).exec((res) => {
      const e = res && res[0];
      if (this._consentDisposed || this._hidden || !e || !e.node) return;
      try {
        const w = e.width || fb.width, h = e.height || fb.height;
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const dpr = Number(info && info.pixelRatio) > 0 ? Number(info.pixelRatio) : 2;
        e.node.width = Math.round(w * dpr);
        e.node.height = Math.round(h * dpr);
        const ctx = e.node.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        draw({ ctx, width: w, height: h });
      } catch (err) {}
    });
  },
  drawHistoryTrendChart() {
    const hc = this.data.historyCompare;
    if (!hc || !hc.hasSeries) return;
    const s = hc.series;
    this.withCanvas2D("#historyTrendCanvas", { width: 310, height: 140 }, ({ ctx, width, height }) => {
      ctx.clearRect(0, 0, width, height);
      const pL = 34, pR = 16, pT = 16, pB = 26, pW = Math.max(40, width - pL - pR), pH = Math.max(40, height - pT - pB);
      const vals = s.map((it) => it.value), rMin = Math.min(...vals), rMax = Math.max(...vals), sp = Math.max(1, rMax - rMin);
      const minV = Math.floor((rMin - sp * 0.2) * 10) / 10, maxV = Math.ceil((rMax + sp * 0.2) * 10) / 10;
      const yFor = (v) => pT + pH * (1 - (v - minV) / Math.max(0.1, maxV - minV));
      ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.font = "11px sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
      [maxV, (maxV + minV) / 2, minV].forEach((tk) => {
        const y = yFor(tk);
        ctx.beginPath(); ctx.moveTo(pL, y); ctx.lineTo(width - pR, y); ctx.stroke();
        ctx.fillStyle = C.muted; ctx.fillText(fmtNum(tk), pL - 6, y);
      });
      const cs = s.map((pt, i) => ({ x: pL + (pW * i) / Math.max(1, s.length - 1), y: yFor(pt.value), pt }));
      const segments = [];
      let seg = [];
      cs.forEach((c, i) => {
        if (i === 0) { seg = [c]; return; }
        if (c.pt.comparableToPrevious !== false) seg.push(c);
        else { segments.push(seg); seg = [c]; }
      });
      if (seg.length) segments.push(seg);
      const g = ctx.createLinearGradient(0, pT, 0, pT + pH);
      g.addColorStop(0, "rgba(35,102,110,0.18)"); g.addColorStop(1, "rgba(35,102,110,0.01)");
      segments.forEach((items) => {
        if (items.length < 2) return;
        ctx.beginPath(); ctx.moveTo(items[0].x, items[0].y); items.slice(1).forEach((c) => ctx.lineTo(c.x, c.y));
        ctx.lineTo(items[items.length - 1].x, pT + pH); ctx.lineTo(items[0].x, pT + pH); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
        ctx.beginPath(); ctx.moveTo(items[0].x, items[0].y); items.slice(1).forEach((c) => ctx.lineTo(c.x, c.y));
        ctx.strokeStyle = C.primary; ctx.lineWidth = 2.2; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.stroke();
      });
      const step = cs.length <= 4 ? 1 : Math.ceil(cs.length / 4);
      cs.forEach((c, i) => {
        if (c.pt.isCurrent) { ctx.beginPath(); ctx.arc(c.x, c.y, 8, 0, Math.PI * 2); ctx.fillStyle = "rgba(35,102,110,0.18)"; ctx.fill(); }
        ctx.beginPath(); ctx.arc(c.x, c.y, c.pt.isCurrent ? 4.5 : 3.5, 0, Math.PI * 2); ctx.fillStyle = C.primary; ctx.fill();
        ctx.lineWidth = 1.8; ctx.strokeStyle = C.bg; ctx.stroke();
        if (i === 0 || i === cs.length - 1 || i % step === 0) {
          ctx.fillStyle = C.muted; ctx.textBaseline = "top"; ctx.textAlign = i === 0 ? "left" : i === cs.length - 1 ? "right" : "center";
          ctx.fillText(c.pt.dateLabel, c.x, pT + pH + 7);
        }
      });
    });
  },
  drawPositionCanvas(pp) {
    if (!pp.userPoint) return;
    this.withCanvas2D("#profilePlotCanvas", { width: 310, height: 180 }, ({ ctx, width, height }) => {
      ctx.clearRect(0, 0, width, height); ctx.strokeStyle = C.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(24, height / 2); ctx.lineTo(width - 24, height / 2); ctx.moveTo(width / 2, 20); ctx.lineTo(width / 2, height - 20); ctx.stroke();
      ctx.textBaseline = "middle"; ctx.font = "13px sans-serif";
      (pp.clusterPoints || []).forEach((pt) => {
        const x = (Number(pt.xPercent) / 100) * width, y = (Number(pt.yPercent) / 100) * height;
        ctx.fillStyle = C.soft; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = C.muted; ctx.textAlign = "center"; ctx.fillText(pt.axisLabel || "", x, y);
      });
      const ux = (Number(pp.userPoint.xPercent) / 100) * width, uy = (Number(pp.userPoint.yPercent) / 100) * height;
      ctx.fillStyle = C.primary; ctx.beginPath(); ctx.arc(ux, uy, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = C.ink; ctx.textAlign = ux > width * 0.7 ? "right" : "left";
      ctx.fillText("当前位置", ux > width * 0.7 ? ux - 14 : ux + 14, Math.max(uy - 18, 12));
    });
  },
  drawRadarCanvas(pp) {
    const fs = pp.radarFeatures || [];
    if (fs.length < 3) return;
    this.withCanvas2D("#profileRadarCanvas", { width: 310, height: 200 }, ({ ctx, width, height }) => {
      const cx = width / 2, cy = height / 2, r = Math.min(width * 0.23, height * 0.33);
      const at = (i, d) => { const a = (Math.PI * 2 * i) / fs.length - Math.PI / 2; return { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d }; };
      const poly = (fn) => { ctx.beginPath(); fs.forEach((it, i) => { const p = at(i, fn(it)); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); };
      ctx.clearRect(0, 0, width, height); ctx.strokeStyle = C.line; ctx.lineWidth = 1;
      [0.33, 0.66, 1].forEach((k) => { poly(() => r * k); ctx.stroke(); });
      fs.forEach((_, i) => { const p = at(i, r); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y); ctx.stroke(); });
      ctx.strokeStyle = C.primary; ctx.fillStyle = C.fill; ctx.lineWidth = 2; poly((it) => r * it.value); ctx.fill(); ctx.stroke();
      ctx.fillStyle = C.primary; fs.forEach((it, i) => { const p = at(i, r * it.value); ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fill(); });
      ctx.fillStyle = C.muted; ctx.font = "13px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      fs.forEach((it, i) => { const p = at(i, r + 16); ctx.fillText(it.axisLabel || String(i + 1), Math.max(10, Math.min(p.x, width - 10)), Math.max(10, Math.min(p.y, height - 10))); });
    });
  },
  drawScaleDimensionChart() {
    const v = this.data.scaleVisualization, fs = (v && v.radarFeatures) || [];
    if (!v || !v.showRadar || fs.length < 3) return;
    this.withCanvas2D("#dimensionRadarCanvas", { width: 314, height: 220 }, ({ ctx, width, height }) => {
      const cx = width / 2, cy = height / 2, ang = (i) => (Math.PI * 2 * i) / fs.length - Math.PI / 2;
      const lws = fs.map((it) => estW(it.axisLabel, 13));
      const r = Math.max(width * 0.15, fs.reduce((lim, _, i) => { const c = Math.abs(Math.cos(ang(i))); return c > 0.25 ? Math.min(lim, (cx - lws[i] - 2) / c) : lim; }, Math.min(width * 0.23, height * 0.33)));
      const at = (i, d) => { const a = ang(i); return { angle: a, x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d }; };
      const poly = (fn) => { ctx.beginPath(); fs.forEach((it, i) => { const p = at(i, fn(it)); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); };
      ctx.clearRect(0, 0, width, height); ctx.strokeStyle = C.line; ctx.lineWidth = 1;
      [0.25, 0.75, 1].forEach((k) => { poly(() => r * k); ctx.stroke(); });
      fs.forEach((_, i) => { const p = at(i, r); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y); ctx.stroke(); });
      ctx.strokeStyle = C.muted; ctx.lineWidth = 1.25; if (ctx.setLineDash) ctx.setLineDash([4, 3]);
      poly((it) => r * Number(it.referenceValue === undefined ? 0.5 : it.referenceValue)); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      ctx.strokeStyle = C.primary; ctx.fillStyle = C.fill; ctx.lineWidth = 2; poly((it) => r * Number(it.value)); ctx.fill(); ctx.stroke();
      ctx.fillStyle = C.primary; fs.forEach((it, i) => { const p = at(i, r * Number(it.value)); ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fill(); });
      ctx.fillStyle = C.ink; ctx.font = "13px sans-serif"; ctx.textBaseline = "middle";
      fs.forEach((it, i) => {
        const p = at(i, r + 12), c = Math.cos(p.angle), align = c > 0.25 ? "left" : c < -0.25 ? "right" : "center", lw = lws[i];
        const x = align === "right" ? Math.max(p.x, lw) : align === "left" ? Math.min(p.x, width - lw) : Math.max(lw / 2, Math.min(p.x, width - lw / 2));
        ctx.textAlign = align; ctx.fillText(it.axisLabel, x, Math.max(10, Math.min(p.y, height - 10)));
      });
    });
  },
  retestWorksheet() { const wid = this.data.effectiveWorksheetId || this.data.worksheetId; if (wid) nav(`/pages/assessment-detail/index?id=${encodeURIComponent(wid)}`); },
  openRecommendedCardItem(e) {
    const ps = this.data.profileSummary, tr = this.data.trainingRecommendation;
    if ((this.data.riskSummary && this.data.riskSummary.riskLevel === "high") || (ps && !ps.canOpenRecommendedCards) || (!tr && this.data.recommendationBlocked)) return wx.showToast({ title: "当前没有普通训练卡推荐，请先查看现实支持提示。", icon: "none" });
    const cid = String((e.currentTarget.dataset && e.currentTarget.dataset.cardId) || "");
    return cid ? nav(`/pages/task-detail/index?card_id=${encodeURIComponent(cid)}`) : this.openRecommendedCards();
  },
  openRecommendedCards() {
    const ps = this.data.profileSummary, tr = this.data.trainingRecommendation;
    if ((this.data.riskSummary && this.data.riskSummary.riskLevel === "high") || (ps && !ps.canOpenRecommendedCards) || (!tr && this.data.recommendationBlocked)) return wx.showToast({ title: "当前没有普通训练卡推荐，请先查看现实支持提示。", icon: "none" });
    if (tr && tr.cardIds && tr.cardIds.length) return nav(`/pages/task-detail/index?card_ids=${encodeURIComponent(tr.cardIds.join(","))}&source=assessment`);
    if (ps && ps.recommendedCardIds && ps.recommendedCardIds.length) return nav(`/pages/task-detail/index?card_ids=${encodeURIComponent(ps.recommendedCardIds.join(","))}&source=assessment`);
    const target = (this.data.result && this.data.result.target_url) || (this.data.profilePosition && this.data.profilePosition.target_url) || "";
    return target ? nav(target) : switchTabSafe("/pages/training/index");
  },
  openSpecialtyBridge() {
    const bridge = this.data.specialtyBridge;
    if (this.data.highRisk || !bridge || !bridge.url) return;
    nav(bridge.url);
  },
  openEmergencyGuide() { nav("/pages/emergency-guide/index", { fallbackRedirect: true, fallbackToast: "请直接联系身边可信赖的人或拨打官方热线" }); },
  openEmergencyResources() { nav("/pages/emergency-resources/index", { fallbackRedirect: true, fallbackToast: "请直接联系身边可信赖的人或拨打官方热线" }); },
  backToAssessment() {
    const go = () => wx.redirectTo && wx.redirectTo({ url: "/pages/assessment/index", fail: () => wx.showToast && wx.showToast({ title: "页面暂时未能返回，请稍后再试", icon: "none" }) });
    if (!wx.navigateBack) return go();
    wx.navigateBack({ delta: 2, fail: () => wx.navigateBack({ delta: 1, fail: go }) });
  },
});
