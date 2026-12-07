// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
Component({
  options: { styleIsolation: "apply-shared" },
  properties: {
    text: { type: String, value: "" },
    consented: { type: Boolean, value: false },
    sending: { type: Boolean, value: false },
    error: { type: String, value: "" },
  },
  methods: {
    confirm() {
      this.triggerEvent("confirm");
    },
  },
});
