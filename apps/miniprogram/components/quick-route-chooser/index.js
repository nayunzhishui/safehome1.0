// Author: Antigravity | Date: 2026-11-29 | Tool created by Antigravity
// 可复用「30 秒帮我选」分流组件：按当下状态透明推荐唯一主推入口与次选轻链。

const { QUICK_ROUTE_STATES, resolveQuickRoute } = require("../../utils/entryGuidance");

Component({
  options: { styleIsolation: "apply-shared" },

  properties: {
    expanded: {
      type: Boolean,
      value: true,
    },
    inHome: {
      type: Boolean,
      value: false,
    },
    collapsible: {
      type: Boolean,
      value: false,
    },
  },

  data: {
    states: QUICK_ROUTE_STATES,
    selectedId: "",
    selectedRoute: null,
  },

  methods: {
    selectState(event) {
      const stateId = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id;
      const route = resolveQuickRoute(stateId);
      if (!route) return;
      this.setData({
        selectedId: route.id,
        selectedRoute: route,
      });
    },

    openPrimary() {
      const route = this.data.selectedRoute;
      if (!route) return;
      if (route.actionType === "quick_card") {
        if (this.properties.inHome) {
          this.triggerEvent("quickcard", { group: "heat" });
          return;
        }
        const fallback = route.fallbackUrl || route.url;
        if (fallback) {
          wx.navigateTo({ url: fallback });
        }
        return;
      }
      if (route.url) {
        wx.navigateTo({ url: route.url });
      }
    },

    openSecondary() {
      const route = this.data.selectedRoute;
      const secondaryUrl = route && route.secondary && route.secondary.url;
      if (!secondaryUrl) return;
      wx.navigateTo({ url: secondaryUrl });
    },

    handleClose() {
      this.triggerEvent("close");
    },
  },
});
