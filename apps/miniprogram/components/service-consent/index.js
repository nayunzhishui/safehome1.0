Component({
  options: { styleIsolation: "apply-shared" },
  properties: { notice: { type: Object, value: null } },
  data: { checked: false, fullExpanded: false },
  observers: {
    notice() {
      this.setData({ checked: false, fullExpanded: false });
    },
  },
  methods: {
    stop() {},
    check(event) {
      this.setData({ checked: event.detail.value.includes("agree") });
    },
    toggle() {
      this.setData({ checked: !this.data.checked });
    },
    toggleFull() {
      this.setData({ fullExpanded: !this.data.fullExpanded });
    },
    agree() {
      if (this.data.checked) this.triggerEvent("decision", { agreed: true });
    },
    refuse() {
      this.triggerEvent("decision", { agreed: false });
    },
    privacy() {
      wx.navigateTo({ url: "/subpackages/tools/pages/settings-detail/index?type=privacy" });
    },
  },
});
