// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");

const api = createStaffApi();
const PAGE_SIZE = 20;

const ROLE_LABELS = {
  parent: "普通参与者",
  student: "学生参与者",
  researcher: "研究员",
  supervisor: "督导",
  admin: "总管理",
};

const ROLE_FILTERS = [
  { id: "", label: "全部" },
  { id: "researcher", label: "研究员" },
  { id: "supervisor", label: "督导" },
  { id: "parent", label: "普通参与者" },
];

const ACTIONS = {
  parent: [
    { role: "researcher", label: "授予研究员", danger: false },
    { role: "supervisor", label: "授予督导", danger: false },
  ],
  researcher: [
    { role: "supervisor", label: "调整为督导", danger: false },
    { role: "parent", label: "收回资格", danger: true },
  ],
  supervisor: [
    { role: "researcher", label: "调整为研究员", danger: false },
    { role: "parent", label: "收回资格", danger: true },
  ],
};

function decorate(item) {
  const lastSeen = String(item.last_login_at || item.created_at || "").slice(0, 10);
  const role = String(item.role || "parent");
  const roleTone = role === "admin" ? "admin" : (role === "researcher" || role === "supervisor" ? "staff" : "neutral");
  return {
    ...item,
    displayName: item.nickname || "未设置昵称",
    shortId: String(item.id || "").slice(-6) || "未知",
    roleLabel: ROLE_LABELS[role] || role,
    roleTone,
    lastSeenText: lastSeen,
    actions: item.grantable ? ACTIONS[role] || [] : [],
    note: !item.grantable && role !== "admin" ? "非微信登录账号暂不支持在此变更角色。" : "",
  };
}

Component({
  options: { styleIsolation: "apply-shared" },

  data: {
    filters: ROLE_FILTERS,
    roleFilter: "",
    query: "",
    items: [],
    total: 0,
    loading: false,
    error: "",
    busyId: "",
  },

  lifetimes: {
    attached() {
      this.load(true);
    },
    detached() {
      if (this.searchTimer) clearTimeout(this.searchTimer);
    },
  },

  methods: {
    async load(reset) {
      const offset = reset ? 0 : this.data.items.length;
      const requestId = (this.requestId = (this.requestId || 0) + 1);
      this.setData({ loading: true, error: "" });
      try {
        const params = { limit: PAGE_SIZE, offset };
        if (this.data.query) params.q = this.data.query;
        if (this.data.roleFilter) params.role = this.data.roleFilter;
        const result = await api.listAccounts(params);
        if (requestId !== this.requestId) return;
        const items = (result.items || []).map(decorate);
        this.setData({
          items: reset ? items : this.data.items.concat(items),
          total: Number(result.total || 0),
          loading: false,
        });
      } catch (error) {
        if (requestId !== this.requestId) return;
        this.setData({ loading: false, error: error.message || "账号列表暂时未能读取，请稍后刷新重试。" });
      }
    },

    onQueryInput(event) {
      this.setData({ query: String((event.detail && event.detail.value) || "").trim() });
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.load(true), 400);
    },

    pickFilter(event) {
      const id = event.currentTarget.dataset.id || "";
      if (id === this.data.roleFilter) return;
      this.setData({ roleFilter: id });
      this.load(true);
    },

    loadMore() {
      if (!this.data.loading && this.data.items.length < this.data.total) this.load(false);
    },

    changeRole(event) {
      const { id, role } = event.currentTarget.dataset;
      const item = this.data.items.find((entry) => entry.id === id);
      if (!item || this.data.busyId || !item.actions.some((action) => action.role === role)) return;
      const fromRole = ROLE_LABELS[item.role] || item.role;
      const toRole = ROLE_LABELS[role] || role;
      const isRevoke = role === "parent";
      wx.showModal({
        title: isRevoke ? "确认收回工作台资格" : "确认调整账号角色",
        content: `目标账号：${item.displayName}（尾号 ${item.shortId}）\n角色变更：${fromRole} -> ${toRole}\n\n确认后对方将被立即退出当前登录状态，需重新登录后新权限才会生效。`,
        confirmText: isRevoke ? "确认收回" : "确认调整",
        cancelText: "取消",
        success: (result) => {
          if (result.confirm) this.applyRole(item, role);
        },
      });
    },

    async applyRole(item, role) {
      this.setData({ busyId: item.id });
      try {
        const result = await api.changeAccountRole(item.id, role);
        const updated = decorate(result.account);
        this.setData({
          busyId: "",
          items: this.data.items.map((entry) => (entry.id === item.id ? updated : entry)),
        });
        wx.showToast({ title: "角色已更新", icon: "success" });
      } catch (error) {
        this.setData({ busyId: "" });
        wx.showToast({ title: error.message || "角色调整未完成，请稍后重试", icon: "none" });
      }
    },
  },
});
