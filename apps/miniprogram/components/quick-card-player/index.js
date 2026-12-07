// B1 急救卡浮层：点一个分数就开始 → 照着做（有语音就播放）→ 再点一个分数 → 看前后分数。
// 卡片正文由页面从 GET /api/cards 取来传进来，不写死在这里。保存由页面负责，这里只发 completed 事件。
const SCORES_GRID = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const UNSET = -1;

function vibrateLight() {
  try {
    if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "light" });
    }
  } catch (error) {}
}

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    show: { type: Boolean, value: false },
    group: { type: String, value: "heat" },
    // [{ id, title, duration_minutes, steps, example, stopRule, audio_file_id }]
    cards: { type: Array, value: [] },
    loadError: { type: Boolean, value: false },
    loggedIn: { type: Boolean, value: false },
    saveMessage: { type: String, value: "" },
  },
  data: {
    scoresGrid: SCORES_GRID,
    phase: "before", // before → playing → after → done
    index: 0,
    emotionBefore: UNSET,
    emotionAfter: UNSET,
    hasAudio: false,
    audioFailed: false,
    checkedSteps: {},
  },
  observers: {
    show(show) {
      this.stopAudio();
      if (show) {
        this.setData({
          phase: "before",
          index: 0,
          emotionBefore: UNSET,
          emotionAfter: UNSET,
          hasAudio: false,
          audioFailed: false,
          checkedSteps: {},
        });
      }
    },
  },
  lifetimes: {
    detached() {
      this.stopAudio();
    },
  },
  pageLifetimes: {
    hide() {
      this.stopAudio();
    },
  },
  methods: {
    currentCard() {
      return this.data.cards[this.data.index] || {};
    },
    // 只有 audio_ready === true 且有真实非空文件/地址才播放（DEF-20）；否则只看文字步骤
    playAudio() {
      this.stopAudio();
      const card = this.currentCard();
      const src = card.audio_ready === true ? String(card.audio_url || card.audio_file_id || "").trim() : "";
      if (!src || !wx.createInnerAudioContext) {
        this.setData({ hasAudio: false });
        return;
      }
      const audio = wx.createInnerAudioContext();
      audio.src = src;
      audio.onError(() => {
        this.stopAudio();
        this.setData({ audioFailed: true, hasAudio: false });
      });
      audio.play();
      this._audio = audio;
      this.setData({ hasAudio: true, audioFailed: false });
    },
    stopAudio() {
      if (!this._audio) return;
      try {
        this._audio.stop();
        this._audio.destroy();
      } catch (error) {
        // 已经销毁的就算了
      }
      this._audio = null;
    },
    start(score) {
      this.setData({ emotionBefore: score, phase: "playing", checkedSteps: {} });
      this.playAudio();
      this.triggerEvent("started", { card_id: this.currentCard().id, group: this.data.group });
    },
    onPickBefore(event) {
      vibrateLight();
      this.start(Number(event.currentTarget.dataset.score));
    },
    onStartWithoutScore() {
      this.start(UNSET);
    },
    onToggleStep(event) {
      const idx = String(event.currentTarget.dataset.index);
      const next = { ...this.data.checkedSteps, [idx]: !this.data.checkedSteps[idx] };
      vibrateLight();
      this.setData({ checkedSteps: next });
    },
    onCopyExample() {
      const text = String(this.currentCard().example || "").trim();
      if (!text || typeof wx === "undefined" || typeof wx.setClipboardData !== "function") return;
      vibrateLight();
      wx.setClipboardData({
        data: text,
        success: () => {
          if (typeof wx.showToast === "function") {
            wx.showToast({ title: "已复制这句话", icon: "none" });
          }
        },
      });
    },
    onSwitchCard() {
      if (this.data.cards.length < 2) return;
      this.setData({ index: (this.data.index + 1) % this.data.cards.length, checkedSteps: {} });
      this.playAudio();
    },
    onFinishPractice() {
      this.stopAudio();
      this.setData({ phase: "after" });
    },
    finish(score) {
      if (this.data.phase === "done") return;
      this.setData({ emotionAfter: score, phase: "done" });
      this.triggerEvent("completed", {
        card_id: this.currentCard().id,
        group: this.data.group,
        completed: true,
        emotion_before: this.data.emotionBefore >= 0 ? this.data.emotionBefore : undefined,
        emotion_after: score >= 0 ? score : undefined,
      });
    },
    onPickAfter(event) {
      vibrateLight();
      this.finish(Number(event.currentTarget.dataset.score));
    },
    onFinishWithoutScore() {
      this.finish(UNSET);
    },
    onLogin() {
      this.triggerEvent("login");
    },
    onRetry() {
      this.triggerEvent("retry");
    },
    onClose() {
      this.stopAudio();
      this.triggerEvent("close");
    },
    onOpenEmergency() {
      this.stopAudio();
      wx.navigateTo({
        url: "/pages/emergency-guide/index",
        fail: () => {
          if (typeof wx.redirectTo === "function") {
            wx.redirectTo({ url: "/pages/emergency-guide/index" });
          }
        },
      });
    },
  },
});
