// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 个人养育压力模式图谱与近 30 天回看组件（W3-03 / W4-04 3/7 次解锁 + 4 模块图谱 + 永久可读快照 + W2-04 熔断）。
const { wrapText, drawAndExportLongImage } = require("../../utils/longImage");
const safetyState = require("../../utils/safetyState");

const SECTION_LABELS = {
  pattern_map: "个人养育压力模式图谱（4 大模块）",
  scene_time: "高频耗电时段与触发画面",
  scene_words: "不同场景常出现的感受词",
  scene_cards: "各场景练完微卡的温度变化",
  worksheet_compare: "同一份测评的前后对照",
  vs_previous: "和前 30 天比一比",
  own_words: "你写下的原话回看",
};

const SLOT_LABELS = {
  morning: "早晨（6–9 点）",
  daytime: "白天（9–17 点）",
  evening: "傍晚（17–20 点）",
  night: "晚上（20–23 点）",
  late_night: "深夜（23–6 点）",
};

// 5 维白话映射兜底（与 content/scene_cluster_triage_routing.json 5 项潜在因子严格一致，严禁露出内部码）
const FACTOR_PLAIN_LABELS = {
  "LF-A": "高标准苛责与评价压力",
  "LF-B": "催促控制与节律拉扯",
  "LF-C": "情绪压抑与冲动爆发",
  "LF-D": "精力透支与分工负荷",
  "LF-E": "冲突冷战与修复空间",
};

const INTERNAL_CODE_RE = /\b(?:LF-[A-E]|CL-0[1-7]|PBA|SCS|PRFQ|RSCA|HPLP|SA-\d+|K-\d{2,3}|E-\d{2,3}|L[0-3])\b[：:\s\u00b7-]*/g;

function cleanText(raw = "") {
  return String(raw || "").replace(INTERNAL_CODE_RE, "").replace(/\s{2,}/g, " ").trim();
}

function formatDropText(item) {
  const drop = Number(item.median_drop);
  const count = Number(item.count || 0);
  if (!Number.isFinite(drop) || drop === 0) {
    return `练完中位变化不大（${count} 次）`;
  }
  if (drop > 0) {
    return `练完中位降了 ${drop} 分（${count} 次）`;
  }
  return `练完中位升了 ${Math.abs(drop)} 分（${count} 次）`;
}

function buildPatternMapView(patternMap) {
  if (!patternMap || typeof patternMap !== "object") return null;
  const drainWindows = (patternMap.top_drain_windows || []).map((item, idx) => ({
    key: `drain-${idx}`,
    rank: `0${idx + 1}`,
    scene: cleanText(item.scene || item.cluster_label || "高频互动场景"),
    slotLabel: SLOT_LABELS[item.slot] || cleanText(item.slot_label || ""),
    count: Number(item.count) || 0,
    medianIntensity: item.median_intensity,
  }));

  const fiveFactors = (patternMap.five_factor_profile || []).map((item, idx) => {
    const share = Math.max(0, Math.min(100, Math.round((Number(item.relative_share) || 0) * 100)));
    const tone = share >= 28 ? "high" : share >= 16 ? "mid" : "low";
    return {
      key: `factor-${idx}`,
      label: cleanText(item.label) || FACTOR_PLAIN_LABELS[item.code] || "日常压力维度",
      pct: share,
      barWidth: Math.max(8, share),
      tone,
    };
  });

  const strengths = patternMap.protective_strengths || {};
  const topCoolingCards = (strengths.top_cooling_cards || []).slice(0, 2).map((item, idx) => ({
    key: `cool-${idx}`,
    title: cleanText(item.title || "降温微动作卡"),
    dropText: formatDropText(item),
  }));
  const alreadyDoingWell = (strengths.already_doing_well || []).map((line) => cleanText(line)).filter(Boolean);

  const route = patternMap.two_week_micro_route || {};
  const week1 = route.week_1
    ? {
        focusLabel: cleanText(route.week_1.focus_factor_label || "第 1 周优先缓和方向"),
        action: cleanText(route.week_1.micro_action || ""),
      }
    : null;
  const week2 = route.week_2
    ? {
        focusLabel: cleanText(route.week_2.focus_factor_label || "第 2 周巩固与修复"),
        action: cleanText(route.week_2.micro_action || ""),
      }
    : null;

  const stage = patternMap.unlock_stage || "initial";
  return {
    title: cleanText(patternMap.title || "个人养育压力模式图谱"),
    stageLabel: stage === "deepened" ? "深化版已就绪" : "初版预览已点亮",
    drainWindows,
    fiveFactors,
    topCoolingCards,
    alreadyDoingWell,
    week1,
    week2,
    routeNote: cleanText(route.note || ""),
    boundaryNotice: cleanText((patternMap.mapping_transparency && patternMap.mapping_transparency.boundary_notice) || ""),
  };
}

function buildPreviewProgress(preview) {
  if (!preview || typeof preview !== "object") return null;
  const count = Math.max(0, Number(preview.record_count) || 0);
  const initial = Number(preview.initial_threshold || preview.threshold) || 3;
  const deep = Math.max(initial, Number(preview.deepened_threshold) || 7);
  const rawStage = String(preview.unlock_stage || "");
  const stage = (count >= deep || rawStage === "deepened")
    ? "deepened"
    : (count >= initial || rawStage === "initial" || rawStage === "initial_preview")
      ? "initial_preview"
      : "locked";
  const percent = Math.min(100, Math.round((count / deep) * 100));
  let headline = `已累计 ${count} 次有效记录（永不清零），再记 ${Math.max(0, initial - count)} 次即可点亮初版模式图谱。`;
  let stageBadge = `${count}/${initial} 次点亮初版`;
  if (stage === "deepened") {
    headline = `已累计 ${count} 次有效记录（永不清零），深化版《个人养育压力模式图谱》已就绪。`;
    stageBadge = "深化版已就绪";
  } else if (stage === "initial_preview") {
    headline = `已累计 ${count} 次有效记录（永不清零），初版图谱已点亮；再记 ${Math.max(0, deep - count)} 次升级深化版。`;
    stageBadge = "初版已点亮";
  }
  return { count, initial, deep, stage, percent, headline, stageBadge };
}

function buildReportView(report) {
  if (!report || typeof report !== "object" || (!report.sections && !report.pattern_map)) {
    return null;
  }
  const sections = report.sections || {};
  const safety = report.safety || {};
  const showSupportFirst = Boolean(safety.show_support_first);
  const supportMessage = cleanText((sections.support && sections.support.message)
    || "这份记录里有需要优先照顾自己的信号。先联系身边可信赖的人、当地紧急服务或线下专业机构；图谱可以以后再看。");

  const patternMap = buildPatternMapView(report.pattern_map);

  const sceneTimeCells = (sections.scene_time && sections.scene_time.cells || []).map((cell, index) => ({
    key: `${cell.scene || ""}-${cell.slot || ""}-${index}`,
    scene: cleanText(cell.scene || "其他"),
    slotLabel: SLOT_LABELS[cell.slot] || cleanText(cell.slot || ""),
    count: cell.count || 0,
    medianIntensity: cell.median_intensity,
  }));

  const sceneWordItems = (sections.scene_words && sections.scene_words.items || []).map((item, index) => ({
    key: `${item.scene || ""}-${index}`,
    scene: cleanText(item.scene || "其他"),
    emotionsText: Array.isArray(item.top_emotions) && item.top_emotions.length ? item.top_emotions.join("、") : "暂无高频词",
    medianText: item.median_intensity !== null && item.median_intensity !== undefined
      ? `温度中位数 ${item.median_intensity} 分`
      : "",
  }));

  const sceneCardItems = (sections.scene_cards && sections.scene_cards.items || []).map((item, index) => ({
    key: `${item.scene || ""}-${item.card_id || ""}-${index}`,
    scene: cleanText(item.scene || "其他"),
    title: cleanText(item.title || "降温微动作卡"),
    dropText: formatDropText(item),
  }));

  const worksheetCompare = sections.worksheet_compare || {};
  const vsPrevious = sections.vs_previous || {};
  const vsPreviousText = vsPrevious.available
    ? `${vsPrevious.label || "变化不大"}（中位数变化 ${vsPrevious.median_change > 0 ? `+${vsPrevious.median_change}` : vsPrevious.median_change} 分，记录条数变化 ${vsPrevious.record_change > 0 ? `+${vsPrevious.record_change}` : vsPrevious.record_change} 条）`
    : "";

  const byScene = (sections.own_words && sections.own_words.by_scene) || {};
  const ownWordGroups = Object.keys(byScene).map((scene) => ({
    scene: cleanText(scene),
    lines: Array.isArray(byScene[scene]) ? byScene[scene] : [],
  }));

  return {
    id: report.id || "",
    windowText: report.window ? `${report.window.start} 至 ${report.window.end}` : "",
    permanentlyReadable: Boolean(report.permanently_readable || report.unlocked_by_order_id),
    showSupportFirst,
    supportMessage,
    patternMap,
    sceneTimeAvailable: Boolean(sections.scene_time && sections.scene_time.available && sceneTimeCells.length),
    sceneTimeCells,
    sceneWordsAvailable: Boolean(sections.scene_words && sections.scene_words.available && sceneWordItems.length),
    sceneWordItems,
    sceneCardsAvailable: Boolean(sections.scene_cards && sections.scene_cards.available && sceneCardItems.length),
    sceneCardItems,
    worksheetCompareAvailable: Boolean(worksheetCompare.available),
    worksheetCompare,
    vsPreviousAvailable: Boolean(vsPrevious.available),
    vsPreviousText,
    ownWordsAvailable: Boolean(sections.own_words && sections.own_words.available && ownWordGroups.length),
    ownWordGroups,
  };
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    preview: { type: Object, value: null },
    report: { type: Object, value: null },
    historySnapshots: { type: Array, value: [] },
    generating: { type: Boolean, value: false },
  },
  data: {
    reportView: null,
    previewProgress: null,
    previewSections: [],
    commerceSuppressed: false,
    shareCanvasHeight: 1400,
    exporting: false,
  },
  lifetimes: {
    attached() {
      this._detached = false;
      this.setData({ commerceSuppressed: safetyState.isCommerceSuppressed() });
      this.unsubscribeSafety = safetyState.subscribe(() => {
        if (this._detached) return;
        this.setData({ commerceSuppressed: safetyState.isCommerceSuppressed() });
      });
    },
    detached() {
      this._detached = true;
      if (this.unsubscribeSafety) this.unsubscribeSafety();
      this.unsubscribeSafety = null;
    },
  },
  observers: {
    preview(value) {
      const previewProgress = buildPreviewProgress(value);
      const list = value && Array.isArray(value.sections_available) ? value.sections_available : [];
      this.setData({
        previewProgress,
        previewSections: list.map((key) => ({
          key,
          label: SECTION_LABELS[key] || cleanText(key),
        })),
        commerceSuppressed: safetyState.isCommerceSuppressed() || Boolean(value && value.commerce_suppression && value.commerce_suppression.suppressed),
      });
    },
    report(value) {
      this.setData({ reportView: buildReportView(value) });
    },
  },
  methods: {
    onPurchase() {
      const view = this.data.reportView;
      const preview = this.data.preview;
      if (this.data.commerceSuppressed || safetyState.isCommerceSuppressed()
        || (view && view.showSupportFirst)
        || (preview && (preview.show_support_first || preview.commerce_enabled === false))) {
        return;
      }
      this.triggerEvent("purchase", { source: "deep_report" });
    },
    onGenerate() {
      this.triggerEvent("generate");
    },
    onSelectSnapshot(event) {
      const id = event.currentTarget.dataset.id || "";
      if (id) this.triggerEvent("selectsnapshot", { id });
    },
    onOpenPlan() {
      const view = this.data.reportView;
      const preview = this.data.preview;
      if ((view && view.showSupportFirst) || (preview && preview.show_support_first)) return;
      this.triggerEvent("openplan");
      wx.navigateTo({
        url: "/subpackages/tools/pages/personalized-plan/index?tab=rhythm",
        fail: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "页面暂时未能打开，请稍后再试", icon: "none" });
          }
        },
      });
    },
    onExportImage() {
      const view = this.data.reportView;
      if (!view || this.data.exporting || this._detached) return;
      const blocks = [];
      if (view.showSupportFirst) {
        blocks.push({ title: "先照顾好自己", lines: wrapText(view.supportMessage, 28) });
      }
      if (view.patternMap) {
        const pm = view.patternMap;
        if (pm.drainWindows.length) {
          blocks.push({
            title: "高频耗电时段",
            lines: pm.drainWindows.flatMap((w) => wrapText(`${w.scene}（${w.slotLabel}）（${w.count} 次，中位 ${w.medianIntensity} 分）`, 28)),
          });
        }
        if (pm.fiveFactors.length) {
          blocks.push({
            title: "5 维压力结构概览",
            lines: pm.fiveFactors.map((f) => `${f.label}：${f.pct}%`),
          });
        }
        if (pm.week1 && pm.week1.action) {
          blocks.push({
            kind: "practice",
            title: "未来 2 周极轻微调建议",
            lines: wrapText(`第 1 周：${pm.week1.action}`, 28),
          });
        }
      }
      if (!blocks.length && view.sceneTimeAvailable) {
        blocks.push({
          title: SECTION_LABELS.scene_time,
          lines: view.sceneTimeCells.flatMap((c) => wrapText(`${c.scene}（${c.slotLabel}）：${c.count} 次，温度中位数 ${c.medianIntensity} 分`, 28)),
        });
      }
      if (!blocks.length) {
        blocks.push({ title: "个人养育压力模式图谱", lines: ["当前记录已保存，可继续按自己的节奏补充。"] });
      }

      drawAndExportLongImage({
        context: this,
        canvasId: "deepReportShareCanvas",
        headerKicker: "心安处｜个人养育压力模式图谱",
        title: "个人养育压力模式图谱",
        subtitle: view.windowText,
        blocks,
        footnote: "日常情绪观察与自我回看手账，不替代医学诊断或心理治疗",
        onHeight: (height, done) => {
          if (this._detached) return;
          this.setData({ shareCanvasHeight: height, exporting: true }, done);
        },
        onSuccess: () => {
          if (this._detached) return;
          this.setData({ exporting: false });
          this.triggerEvent("exportimage");
        },
        onFail: () => {
          if (this._detached) return;
          this.setData({ exporting: false });
          wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" });
        },
      });
    },
    onOpenSupport() {
      wx.navigateTo({
        url: "/pages/emergency-guide/index",
        fail: () => {
          if (typeof wx.redirectTo === "function") {
            wx.redirectTo({
              url: "/pages/emergency-guide/index",
              fail: () => {
                if (typeof wx.showToast === "function") {
                  wx.showToast({ title: "请直接联系身边可信赖的人或拨打官方热线", icon: "none" });
                }
              },
            });
          }
        },
      });
    },
  },
});
