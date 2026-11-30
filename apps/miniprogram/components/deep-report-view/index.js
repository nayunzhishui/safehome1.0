// B4 深度报告：按快照分节显示，不够门槛的节不显示；顶部固定风险提示和求助入口。见 docs/11_商业化开发/开发框架.md 第 6 节。
// 文字只写“练完平均/中位降了几分（几次）”，绝不写“最有效”。
const { wrapText, drawAndExportLongImage } = require("../../utils/longImage");

const SECTION_LABELS = {
  scene_time: "什么时间、哪件事容易拉紧",
  scene_words: "不同场景常出现的感受词",
  scene_cards: "各场景练完卡的温度变化",
  worksheet_compare: "同一份问卷的前后对比",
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

function buildReportView(report) {
  if (!report || typeof report !== "object" || !report.sections || !report.window) {
    return null;
  }
  const sections = report.sections || {};
  const safety = report.safety || {};
  const showSupportFirst = Boolean(safety.show_support_first);
  const supportMessage = (sections.support && sections.support.message)
    || "这份记录里有需要优先照顾自己的信号。先联系身边可信赖的人、当地紧急服务或线下专业机构；报告的其他部分可以以后再看。";

  const sceneTimeCells = (sections.scene_time && sections.scene_time.cells || []).map((cell, index) => ({
    key: `${cell.scene || ""}-${cell.slot || ""}-${index}`,
    scene: cell.scene || "其他",
    slotLabel: SLOT_LABELS[cell.slot] || cell.slot || "",
    count: cell.count || 0,
    medianIntensity: cell.median_intensity,
  }));

  const sceneWordItems = (sections.scene_words && sections.scene_words.items || []).map((item, index) => ({
    key: `${item.scene || ""}-${index}`,
    scene: item.scene || "其他",
    emotionsText: Array.isArray(item.top_emotions) && item.top_emotions.length ? item.top_emotions.join("、") : "暂无高频词",
    medianText: item.median_intensity !== null && item.median_intensity !== undefined
      ? `温度中位数 ${item.median_intensity} 分`
      : "",
  }));

  const sceneCardItems = (sections.scene_cards && sections.scene_cards.items || []).map((item, index) => ({
    key: `${item.scene || ""}-${item.card_id || ""}-${index}`,
    scene: item.scene || "其他",
    title: item.title || item.card_id || "",
    dropText: formatDropText(item),
  }));

  const worksheetCompare = sections.worksheet_compare || {};
  const vsPrevious = sections.vs_previous || {};
  const vsPreviousText = vsPrevious.available
    ? `${vsPrevious.label || "变化不大"}（中位数变化 ${vsPrevious.median_change > 0 ? `+${vsPrevious.median_change}` : vsPrevious.median_change} 分，记录条数变化 ${vsPrevious.record_change > 0 ? `+${vsPrevious.record_change}` : vsPrevious.record_change} 条）`
    : "";

  const byScene = (sections.own_words && sections.own_words.by_scene) || {};
  const ownWordGroups = Object.keys(byScene).map((scene) => ({
    scene,
    lines: Array.isArray(byScene[scene]) ? byScene[scene] : [],
  }));

  return {
    windowText: report.window ? `${report.window.start} 至 ${report.window.end}` : "",
    showSupportFirst,
    supportMessage,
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
  properties: {
    preview: { type: Object, value: null }, // GET /api/deep-report/preview
    report: { type: Object, value: null }, // 快照，结构见开发框架第 6.3 节
    generating: { type: Boolean, value: false },
  },
  data: {
    reportView: null,
    previewSections: [],
    shareCanvasHeight: 1400,
    exporting: false,
  },
  observers: {
    preview(value) {
      if (!value || !Array.isArray(value.sections_available)) {
        this.setData({ previewSections: [] });
        return;
      }
      this.setData({
        previewSections: value.sections_available.map((key) => ({
          key,
          label: SECTION_LABELS[key] || key,
        })),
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
      if ((view && view.showSupportFirst) || (preview && preview.show_support_first)) return;
      this.triggerEvent("purchase", { source: "deep_report" });
    },
    onGenerate() {
      this.triggerEvent("generate");
    },
    onOpenPlan() {
      const view = this.data.reportView;
      const preview = this.data.preview;
      if ((view && view.showSupportFirst) || (preview && preview.show_support_first)) return;
      this.triggerEvent("openplan");
      wx.navigateTo({ url: "/subpackages/tools/pages/personalized-plan/index" });
    },
    onExportImage() {
      const view = this.data.reportView;
      if (!view || this.data.exporting) return;
      const blocks = [];
      if (view.showSupportFirst) {
        blocks.push({ title: "先照顾好自己", lines: wrapText(view.supportMessage, 28) });
      }
      if (view.sceneTimeAvailable) {
        blocks.push({
          title: SECTION_LABELS.scene_time,
          lines: view.sceneTimeCells.flatMap((c) => wrapText(`${c.scene} · ${c.slotLabel}：${c.count} 次，温度中位数 ${c.medianIntensity} 分`, 28)),
        });
      }
      if (view.sceneWordsAvailable) {
        blocks.push({
          title: SECTION_LABELS.scene_words,
          lines: view.sceneWordItems.flatMap((i) => wrapText(`${i.scene}：${i.emotionsText}${i.medianText ? `（${i.medianText}）` : ""}`, 28)),
        });
      }
      if (view.sceneCardsAvailable) {
        blocks.push({
          title: SECTION_LABELS.scene_cards,
          lines: view.sceneCardItems.flatMap((i) => wrapText(`${i.scene} · ${i.title}：${i.dropText}`, 28)),
        });
      }
      if (view.worksheetCompareAvailable) {
        const w = view.worksheetCompare;
        blocks.push({
          title: SECTION_LABELS.worksheet_compare,
          lines: wrapText(`${w.worksheet_title}（隔 ${w.days_apart} 天）：前 ${w.earliest_score} 分 → 近 ${w.latest_score} 分`, 28),
        });
      }
      if (view.vsPreviousAvailable) {
        blocks.push({ title: SECTION_LABELS.vs_previous, lines: wrapText(view.vsPreviousText, 28) });
      }
      if (view.ownWordsAvailable) {
        blocks.push({
          title: SECTION_LABELS.own_words,
          lines: view.ownWordGroups.flatMap((g) => wrapText(`${g.scene}：${g.lines.slice(0, 3).join(" / ")}`, 28)),
        });
      }
      if (!blocks.length) {
        blocks.push({ title: "近 30 天记录整理", lines: ["当前记录已保存，可继续按自己的节奏补充。"] });
      }

      drawAndExportLongImage({
        context: this,
        canvasId: "deepReportShareCanvas",
        headerKicker: "心安处 · 近 30 天记录回看",
        title: "近 30 天深度回看手账",
        subtitle: view.windowText,
        blocks,
        footnote: "这是你自己的日常记录，用来看清规律，不替代医学诊断或心理治疗",
        onHeight: (height, done) => this.setData({ shareCanvasHeight: height, exporting: true }, done),
        onSuccess: () => {
          this.setData({ exporting: false });
          this.triggerEvent("exportimage");
        },
        onFail: () => {
          this.setData({ exporting: false });
          wx.showToast({ title: "长图生成失败，请稍后重试", icon: "none" });
        },
      });
    },
    onOpenSupport() {
      wx.navigateTo({ url: "/pages/emergency-guide/index" });
    },
  },
});
