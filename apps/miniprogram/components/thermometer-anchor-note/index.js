// B2 温度计刻度说明：滑块下面的三档文字，当前分数所在的那一档高亮；可展开小表单写下自己的 0–10 分刻度（最多 3 条，每条 ≤40 字）。
// 见 docs/11_商业化开发/开发框架.md 第 4 节。
const DEFAULT_BANDS = [
  { min: 1, max: 3, label: "有点不舒服，还能好好说话" },
  { min: 4, max: 7, label: "明显着急，声音开始变大" },
  { min: 8, max: 10, label: "快控制不住了" },
];
const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const MAX_ANCHORS = 3;
const MAX_TEXT_LENGTH = 40;

Component({
  properties: {
    bands: { type: Array, value: DEFAULT_BANDS },
    mine: { type: Array, value: [] }, // [{ level, text }]
    value: { type: Number, value: 0 },
    scaleMin: { type: Number, value: 1 },
    editable: { type: Boolean, value: false },
    saving: { type: Boolean, value: false },
  },
  data: {
    levels: LEVELS,
    shownBands: DEFAULT_BANDS,
    activeIndex: -1,
    editing: false,
    draftLevel: 8,
    draftText: "",
    formError: "",
  },
  observers: {
    "bands, value, scaleMin"(bands, value, scaleMin) {
      const source = Array.isArray(bands) && bands.length ? bands : DEFAULT_BANDS;
      const list = source.filter((band) => band.max >= scaleMin);
      this.setData({
        shownBands: list,
        activeIndex: list.findIndex((band) => value >= band.min && value <= band.max),
      });
    },
    mine() {
      if (this._pendingCloseAfterSave) {
        this._pendingCloseAfterSave = false;
        this.setData({ editing: false, draftText: "", formError: "" });
      }
    },
  },
  methods: {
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
