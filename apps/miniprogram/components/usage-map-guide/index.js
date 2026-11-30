// Author: Antigravity | Date: 2026-11-29 | Tool created by Antigravity
// 可复用「1 分钟使用地图 + 60 秒轻导览播报」组件：清晰呈现一般性日常工具与特异性专项陪伴两层用法。

const { USAGE_MAP_LAYERS, USAGE_MAP_GUIDE_SCRIPT } = require("../../utils/entryGuidance");
const { createGentleSpeaker } = require("../../utils/companionGuides");

const QUICK_MEMO_ITEMS = [
  { label: "去哪点", value: "急时看「此刻稳住」，反复踩坑进「专项大厅」" },
  { label: "每次几分钟", value: "日常 1–4 分钟，专项 3–8 分钟" },
  { label: "可以随时换", value: "随时切换或暂停，按自己节奏来" },
];

Component({
  options: { styleIsolation: "apply-shared" },

  data: {
    layers: USAGE_MAP_LAYERS,
    quickMemos: QUICK_MEMO_ITEMS,
    scriptLines: USAGE_MAP_GUIDE_SCRIPT,
    totalLines: USAGE_MAP_GUIDE_SCRIPT.length,
    speaking: false,
    currentSubtitle: "",
    currentIndex: 0,
    transcriptOpen: false,
  },

  lifetimes: {
    created() {
      this._speaker = createGentleSpeaker();
    },
    detached() {
      this._stopSpeaker();
    },
  },

  detached() {
    this._stopSpeaker();
  },

  methods: {
    _ensureSpeaker() {
      if (!this._speaker) {
        this._speaker = createGentleSpeaker();
      }
      return this._speaker;
    },

    _stopSpeaker() {
      if (this._speaker) {
        this._speaker.stop();
      }
      if (this.data && (this.data.speaking || this.data.currentSubtitle || this.data.currentIndex)) {
        this.setData({
          speaking: false,
          currentSubtitle: "",
          currentIndex: 0,
        });
      }
    },

    toggleGuidePlay() {
      if (this.data.speaking) {
        this._stopSpeaker();
        return;
      }
      const speaker = this._ensureSpeaker();
      const fullText = USAGE_MAP_GUIDE_SCRIPT.join("\n");
      speaker.play({
        text: fullText,
        onStateChange: (state = {}) => {
          if (!state.speaking) {
            this.setData({
              speaking: false,
              currentSubtitle: "",
              currentIndex: 0,
            });
            return;
          }
          const subtitle = String(state.subtitle || "").trim();
          const idx = USAGE_MAP_GUIDE_SCRIPT.findIndex((line) => line === subtitle);
          const nextIndex = idx >= 0
            ? idx + 1
            : Math.min(USAGE_MAP_GUIDE_SCRIPT.length, (this.data.currentIndex || 0) + 1);
          this.setData({
            speaking: true,
            currentSubtitle: subtitle,
            currentIndex: nextIndex,
          });
        },
      });
    },

    toggleTranscript() {
      this.setData({ transcriptOpen: !this.data.transcriptOpen });
    },

    openLayerEntry(event) {
      const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {};
      const url = dataset.url || "";
      if (!url) return;
      if (dataset.tab === "1") {
        wx.switchTab({ url });
        return;
      }
      wx.navigateTo({ url });
    },
  },
});
