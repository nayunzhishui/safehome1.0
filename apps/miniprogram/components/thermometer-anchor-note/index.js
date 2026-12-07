// 温度计刻度说明：默认展示当前命中档位的一句轻提示（优先展示个人刻度），点“自定义刻度”展开底部抽屉编辑。
const DEFAULT_BANDS = [
  { min: 1, max: 3, label: "较平稳，能按平时节奏沟通" },
  { min: 4, max: 7, label: "胸口开始发紧，容易催促或反复讲道理" },
  { min: 8, max: 10, label: "临近过载，先离场降温不讲道理" },
];
const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const MAX_ANCHORS = 3;
const MAX_TEXT_LENGTH = 40;

Component({
  options: {
    styleIsolation: "apply-shared",
  },
  properties: {
    bands: { type: Array, value: DEFAULT_BANDS },
    mine: { type: Array, value: [] },
    value: { type: Number, value: 0 },
    scaleMin: { type: Number, value: 1 },
    editable: { type: Boolean, value: false },
    saving: { type: Boolean, value: false },
  },
  data: {
    levels: LEVELS,
    shownBands: DEFAULT_BANDS,
    activeIndex: -1,
    activeSummaryTag: "",
    activeSummaryText: DEFAULT_BANDS[1].label,
    activeIsMine: false,
    editing: false,
    draftLevel: 8,
    draftText: "",
    formError: "",
  },
  observers: {
    "bands, mine, value, scaleMin"(bands, mine, value, scaleMin) {
      this.syncActiveSummary(bands, mine, value, scaleMin);
    },
    mine() {
      if (this._pendingCloseAfterSave) {
        this._pendingCloseAfterSave = false;
        this.setData({ editing: false, draftText: "", formError: "" });
      }
    },
  },
  lifetimes: {
    attached() {
      this.syncActiveSummary(this.data.bands, this.data.mine, this.data.value, this.data.scaleMin);
    },
  },
  methods: {
    syncActiveSummary(bands, mine, value, scaleMin) {
      const source = Array.isArray(bands) && bands.length ? bands : DEFAULT_BANDS;
      const list = source.filter((band) => band.max >= scaleMin);
      const numeric = Math.round(Number(value) || 0);
      const activeIndex = list.findIndex((band) => numeric >= band.min && numeric <= band.max);
      const mineList = Array.isArray(mine) ? mine : [];
      const exactMine = mineList.find((item) => Number(item.level) === numeric);
      const activeBand = activeIndex >= 0 ? list[activeIndex] : list[0];
      let activeSummaryTag = "";
      let activeSummaryText = "";
      let activeIsMine = false;
      if (exactMine && exactMine.text) {
        activeSummaryTag = `我的 ${exactMine.level} 分`;
        activeSummaryText = String(exactMine.text);
        activeIsMine = true;
      } else if (activeBand) {
        activeSummaryTag = `${activeBand.min === activeBand.max ? activeBand.min : `${activeBand.min}–${activeBand.max}`} 分`;
        activeSummaryText = String(activeBand.label || "");
      }
      this.setData({
        shownBands: list,
        activeIndex,
        activeSummaryTag,
        activeSummaryText,
        activeIsMine,
      });
    },
    noop() {},
    prefillForLevel(level) {
      const list = Array.isArray(this.data.mine) ? this.data.mine : [];
      const found = list.find((item) => Number(item.level) === Number(level));
      return found ? String(found.text || "") : "";
    },
    onEditMine() {
      const nextEditing = !this.data.editing;
      if (!nextEditing) {
        this.setData({ editing: false, formError: "" });
        return;
      }
      const rawValue = Number(this.data.value);
      const currentValue = Number.isFinite(rawValue) && rawValue >= 0 && rawValue <= 10 ? Math.round(rawValue) : 8;
      this.setData({
        editing: true,
        draftLevel: currentValue,
        draftText: this.prefillForLevel(currentValue),
        formError: "",
      });
      this.triggerEvent("editmine");
    },
    onPickLevel(event) {
      const level = Number(event.currentTarget.dataset.level);
      if (!Number.isInteger(level) || level < 0 || level > 10) return;
      this.setData({
        draftLevel: level,
        draftText: this.prefillForLevel(level),
        formError: "",
      });
    },
    onDraftInput(event) {
      this.setData({
        draftText: String(event.detail.value || "").slice(0, MAX_TEXT_LENGTH),
        formError: "",
      });
    },
    onDeleteMine(event) {
      if (this.data.saving) return;
      const level = Number(event.currentTarget.dataset.level);
      const current = Array.isArray(this.data.mine) ? this.data.mine : [];
      const next = current.filter((item) => Number(item.level) !== level);
      this._pendingCloseAfterSave = false;
      this.setData({ formError: "" });
      this.triggerEvent("save", { anchors: next });
    },
    onSaveDraft() {
      if (this.data.saving) return;
      const level = Number(this.data.draftLevel);
      const text = String(this.data.draftText || "").trim();
      if (!Number.isInteger(level) || level < 0 || level > 10) {
        this.setData({ formError: "请选择 0–10 分之间的刻度。" });
        return;
      }
      if (!text) {
        this.setData({ formError: "请先写下这个分数的感受或表现。" });
        return;
      }
      if (text.length > MAX_TEXT_LENGTH) {
        this.setData({ formError: `每条最多 ${MAX_TEXT_LENGTH} 个字。` });
        return;
      }
      const current = Array.isArray(this.data.mine) ? this.data.mine : [];
      const exists = current.some((item) => Number(item.level) === level);
      if (!exists && current.length >= MAX_ANCHORS) {
        this.setData({ formError: `最多保存 ${MAX_ANCHORS} 条，请先删除一条再添加。` });
        return;
      }
      const next = current
        .filter((item) => Number(item.level) !== level)
        .concat([{ level, text }])
        .sort((a, b) => Number(a.level) - Number(b.level));
      this._pendingCloseAfterSave = true;
      this.setData({ formError: "" });
      this.triggerEvent("save", { anchors: next });
    },
    onCancelEdit() {
      this.setData({ editing: false, formError: "" });
    },
  },
});
