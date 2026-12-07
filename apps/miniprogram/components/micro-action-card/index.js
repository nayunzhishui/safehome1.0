// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 今日唯一 3 分钟微动作卡（W4-03 · DEF-20/24/25/26）：5 格标准骨架。
// 1 正常化共鸣 · 2 语音（仅音频真实就绪）或 60 秒纯文本呼吸节拍 · 3 三步动手 + 孩子冷脸退路
// 4 同行计数 + “我也是”无声共鸣 · 5 练后再滑温度 + 永不清零 3/7 次图谱进度 + 单次温和提醒开关。
// 只负责展示与交互，数据请求由宿主页面完成；计时器与音频在隐藏、换卡、卸载时全部清理。
const BREATH_ROUNDS = 6;
const INHALE_SECONDS = 4;
const EXHALE_SECONDS = 6;
const ROUND_SECONDS = INHALE_SECONDS + EXHALE_SECONDS;
const TOTAL_SECONDS = BREATH_ROUNDS * ROUND_SECONDS;

function breathView(elapsed, running) {
  if (elapsed >= TOTAL_SECONDS) {
    return {
      phase: "done",
      label: "60 秒完成了，感觉一下肩膀是不是松了一点",
      cue: "完成",
      stepLeft: "0",
      round: BREATH_ROUNDS,
      remaining: 0,
      running: false,
    };
  }
  const round = Math.floor(elapsed / ROUND_SECONDS) + 1;
  const inRound = elapsed % ROUND_SECONDS;
  const inhale = inRound < INHALE_SECONDS;
  const left = inhale ? INHALE_SECONDS - inRound : ROUND_SECONDS - inRound;
  return {
    phase: inhale ? "inhale" : "exhale",
    label: inhale ? `慢慢吸气 ${left} 秒` : `长长呼气 ${left} 秒`,
    cue: inhale ? "慢吸" : "长呼",
    stepLeft: String(left),
    round,
    remaining: TOTAL_SECONDS - elapsed,
    running,
  };
}

const IDLE_BREATH = {
  phase: "idle",
  label: "吸气 4 秒，呼气 6 秒，一共 6 轮",
  cue: "呼吸",
  stepLeft: "60",
  round: 0,
  remaining: TOTAL_SECONDS,
  running: false,
};

Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    // { id, title, normalize, why, steps[], coldLine, audioReady, audioSrc, swapLabel, loading, fallback }
    card: { type: Object, value: null },
    grounding: { type: Boolean, value: false },
    // { text, resonated, busy }
    peer: { type: Object, value: null },
    // { count, percent, text, showWeekly }
    progress: { type: Object, value: null },
    loggedIn: { type: Boolean, value: false },
    afterValue: { type: Number, value: 0 },
    afterSet: { type: Boolean, value: false },
    saving: { type: Boolean, value: false },
    afterMessage: { type: String, value: "" },
    reminderOn: { type: Boolean, value: false },
  },
  data: {
    breath: IDLE_BREATH,
    audioPlaying: false,
    audioFailed: false,
  },
  lifetimes: {
    detached() {
      this.stopBreath();
      this.stopAudio();
    },
  },
  pageLifetimes: {
    hide() {
      this.pauseBreath();
      this.stopAudio();
    },
  },
  observers: {
    "card.id"() {
      this.resetBreath();
      this.stopAudio();
      if (this.data.audioFailed) this.setData({ audioFailed: false });
    },
  },
  methods: {
    noop() {},
    startBreath() {
      this.stopBreath();
      if (this.elapsed === undefined || this.elapsed >= TOTAL_SECONDS) this.elapsed = 0;
      this.setData({ breath: breathView(this.elapsed, true) });
      this.timer = setInterval(() => {
        this.elapsed += 1;
        const view = breathView(this.elapsed, this.elapsed < TOTAL_SECONDS);
        this.setData({ breath: view });
        if (this.elapsed >= TOTAL_SECONDS) {
          this.stopBreath();
          this.triggerEvent("breathdone", { card_id: this.data.card && this.data.card.id });
        }
      }, 1000);
    },
    pauseBreath() {
      if (!this.timer) return;
      this.stopBreath();
      this.setData({ breath: { ...breathView(this.elapsed || 0, false), phase: "paused", cue: "暂停", label: "已暂停，准备好再继续" } });
    },
    resetBreath() {
      this.stopBreath();
      this.elapsed = 0;
      this.setData({ breath: IDLE_BREATH });
    },
    stopBreath() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    },
    toggleBreath() {
      if (this.timer) this.pauseBreath();
      else this.startBreath();
    },
    playAudio() {
      const card = this.data.card || {};
      if (!card.audioReady || !card.audioSrc || typeof wx === "undefined" || !wx.createInnerAudioContext) return;
      this.stopAudio();
      const audio = wx.createInnerAudioContext();
      audio.src = card.audioSrc;
      audio.onEnded(() => this.stopAudio());
      audio.onError(() => {
        this.stopAudio();
        this.setData({ audioFailed: true });
      });
      audio.play();
      this.audio = audio;
      this.setData({ audioPlaying: true, audioFailed: false });
    },
    stopAudio() {
      if (this.audio) {
        try {
          this.audio.stop();
          this.audio.destroy();
        } catch (error) {
          // 已销毁的音频上下文再次 stop 会抛错，忽略即可。
        }
      }
      this.audio = null;
      if (this.data.audioPlaying) this.setData({ audioPlaying: false });
    },
    toggleAudio() {
      if (this.audio) this.stopAudio();
      else this.playAudio();
    },
    onSwap() {
      this.triggerEvent("swap");
    },
    onDetail() {
      this.triggerEvent("detail", { card_id: this.data.card && this.data.card.id });
    },
    onEmergency() {
      this.triggerEvent("emergency");
    },
    onResonate() {
      const peer = this.data.peer || {};
      if (peer.resonated || peer.busy) return;
      this.triggerEvent("resonate");
    },
    onAfterChange(event) {
      this.triggerEvent("afterchange", { value: Number(event.detail.value) });
    },
    onRecord() {
      if (!this.data.afterSet || this.data.saving) return;
      this.triggerEvent("record", { value: this.data.afterValue });
    },
    onWeekly() {
      this.triggerEvent("weekly");
    },
    onReminder() {
      this.triggerEvent("reminder", { value: !this.data.reminderOn });
    },
  },
});

module.exports = { breathView, TOTAL_SECONDS };
