// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    originalText: { type: String, value: "" },
    systemText: { type: String, value: "" },
    editable: { type: Boolean, value: false },
  },
  methods: {
    handleEdit(event) {
      if (!this.properties.editable) return;
      const step = (event.currentTarget.dataset && event.currentTarget.dataset.step) || "issue";
      this.triggerEvent("edit", { step });
    },
  },
});
