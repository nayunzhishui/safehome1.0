// 细轨小圆点时间线条目：支持可点击直达详情（select 事件），保持克制米纸排版。
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    state: { type: String, value: "current" },
    kicker: { type: String, value: "" },
    title: { type: String, value: "" },
    body: { type: String, value: "" },
    showLine: { type: Boolean, value: true },
    clickable: { type: Boolean, value: false },
    itemId: { type: String, value: "" },
  },
  methods: {
    onItemTap() {
      if (!this.data.clickable) return;
      this.triggerEvent("select", { id: this.data.itemId });
    },
  },
});
