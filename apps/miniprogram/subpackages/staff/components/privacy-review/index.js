// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
const { createStaffApi } = require("../../services/staffApi");

const api = createStaffApi();

const STATUS_FILTERS = [
  { id: "pending", label: "待受理" },
  { id: "processing", label: "处理中" },
  { id: "completed", label: "已完成" },
  { id: "rejected", label: "已退回" },
  { id: "", label: "全部" },
];

const STATUS_LABELS = {
  pending: "待受理",
  processing: "处理中",
  completed: "已完成",
  rejected: "已退回",
  cancelled: "本人已撤回",
};

const SCOPE_LABELS = {
  account_identity: "账号与身份标识",
  participant_records: "参与者记录与支持性测评",
  feedback_and_training: "反馈、训练与成长记录",
  messages_and_notifications: "站内消息与通知记录",
  relationship_pilot: "关系探索试点资料",
  research_outputs: "研究视图与可导出衍生记录",
  therapeutic_assessment: "治疗性评估协作问题、反馈版本与行动记录",
};

const ACTION_LABELS = {
  start_processing: "受理",
  reject: "退回",
  return_to_pending: "放回待受理",
  participant_appeal: "本人补充说明后重新提交",
  participant_cancel: "本人撤回",
};

const EXECUTION_STATUS_LABELS = {
  completed: "已完成",
  dry_run_completed: "试运行完成",
  blocked: "已被保护规则拦截",
  failed: "执行未完成",
};

function statusTone(status) {
  if (status === "pending" || status === "processing") return "warn";
  if (status === "completed") return "teal";
  return "neutral";
}

function timeText(value) {
  const parsed = Date.parse(String(value || "").replace(/(\.\d{3})\d+/, "$1"));
  if (!Number.isFinite(parsed)) return String(value || "").slice(0, 16).replace("T", " ");
  const date = new Date(parsed);
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function tailCode(value) {
  return String(value || "").trim().slice(-6);
}

function decorateDetail(detail) {
  const request = detail.request || {};
  return {
    ...detail,
    request,
    requestShortId: tailCode(request.id),
    accountShortId: tailCode(request.user_id),
    statusText: STATUS_LABELS[request.status] || request.status,
    statusTone: statusTone(request.status),
    createdText: timeText(request.created_at),
    scopeText: (request.handling_scope || []).map((key) => SCOPE_LABELS[key] || key).join("、"),
    trail: (detail.actions || []).map(
      (item) => `${timeText(item.created_at)} / ${ACTION_LABELS[item.action] || "其他处理"}${item.note ? `：${item.note}` : ""}`,
    ),
    approvalCount: (detail.approvals || []).filter((item) => item.decision === "approved").length,
    executionRows: (detail.executions || []).map(
      (item) => `${timeText(item.started_at)} / ${item.mode === "dry_run" ? "试运行" : "正式执行"} / ${EXECUTION_STATUS_LABELS[item.status] || item.status}`,
    ),
  };
}

function matchesConfirmCode(input, detail) {
  const clean = String(input || "").trim().toLowerCase();
  if (!clean || !detail) return false;
  const targets = [
    detail.requestShortId,
    detail.accountShortId,
    detail.request && detail.request.id,
    detail.request && detail.request.user_id,
  ]
    .map((val) => String(val || "").trim().toLowerCase())
    .filter(Boolean);
  return targets.includes(clean);
}

Component({
  options: { styleIsolation: "apply-shared" },

  data: {
    filters: STATUS_FILTERS,
    status: "pending",
    items: [],
    total: 0,
    loading: false,
    error: "",
    detail: null,
    scopes: [],
    note: "",
    preview: null,
    confirmCode: "",
    confirmMatched: false,
    busy: "",
    resultText: "",
  },

  lifetimes: {
    attached() {
      this.load(true);
    },
  },

  methods: {
    async load(reset) {
      const page = reset ? 1 : Math.floor(this.data.items.length / 20) + 1;
      this.setData({ loading: true, error: "" });
      try {
        const params = { page, page_size: 20 };
        if (this.data.status) params.status = this.data.status;
        const result = await api.listPrivacyRequestsForReview(params);
        const items = (result.items || []).map((item) => ({
          ...item,
          statusText: STATUS_LABELS[item.status] || item.status,
          statusTone: statusTone(item.status),
          createdText: timeText(item.created_at),
          shortId: tailCode(item.user_id) || "未知",
          requestShortId: tailCode(item.id) || "未知",
        }));
        this.setData({
          items: reset ? items : this.data.items.concat(items),
          total: Number(result.total || 0),
          loading: false,
        });
      } catch (error) {
        this.setData({ loading: false, error: error.message || "删除申请暂时未能读取，请稍后重试。" });
      }
    },

    pickFilter(event) {
      const id = event.currentTarget.dataset.id || "";
      if (id === this.data.status) return;
      this.setData({ status: id, detail: null, preview: null, confirmCode: "", confirmMatched: false });
      this.load(true);
    },

    loadMore() {
      if (!this.data.loading && this.data.items.length < this.data.total) this.load(false);
    },

    async openRequest(event) {
      const id = event.currentTarget.dataset.id;
      if (!id || this.data.busy) return;
      this.setData({
        busy: "open",
        preview: null,
        resultText: "",
        note: "",
        confirmCode: "",
        confirmMatched: false,
      });
      try {
        const detail = decorateDetail(await api.getPrivacyRequestForReview(id));
        const scopes = (detail.request.handling_scope || []).length
          ? detail.request.handling_scope
          : Object.keys(SCOPE_LABELS);
        this.setData({ detail, scopes: this.scopeChips(scopes) });
      } catch (error) {
        wx.showToast({ title: error.message || "申请详情暂时未能打开", icon: "none" });
      } finally {
        this.setData({ busy: "" });
      }
    },

    closeDetail() {
      this.setData({
        detail: null,
        preview: null,
        resultText: "",
        confirmCode: "",
        confirmMatched: false,
      });
    },

    scopeChips(selected) {
      return Object.keys(SCOPE_LABELS).map((key) => ({
        key,
        label: SCOPE_LABELS[key],
        selected: selected.includes(key),
      }));
    },

    toggleScope(event) {
      const key = event.currentTarget.dataset.key;
      this.setData({
        scopes: this.data.scopes.map((item) => (item.key === key ? { ...item, selected: !item.selected } : item)),
      });
    },

    onNoteInput(event) {
      this.setData({ note: String((event.detail && event.detail.value) || "") });
    },

    onConfirmCodeInput(event) {
      const confirmCode = String((event.detail && event.detail.value) || "");
      this.setData({
        confirmCode,
        confirmMatched: matchesConfirmCode(confirmCode, this.data.detail),
      });
    },

    async refreshDetail() {
      const detail = decorateDetail(await api.getPrivacyRequestForReview(this.data.detail.request.id));
      this.setData({
        detail,
        confirmMatched: matchesConfirmCode(this.data.confirmCode, detail),
      });
      this.load(true);
    },

    async transition(event) {
      const action = event.currentTarget.dataset.action;
      const detail = this.data.detail;
      if (!detail || this.data.busy) return;
      const note = this.data.note.trim();
      const scope = this.data.scopes.filter((item) => item.selected).map((item) => item.key);
      if (action === "start_processing" && !scope.length) {
        wx.showToast({ title: "请至少选择一个处理范围", icon: "none" });
        return;
      }
      if (action !== "start_processing" && !note) {
        wx.showToast({ title: "请先填写处理原因", icon: "none" });
        return;
      }
      this.setData({ busy: action });
      try {
        await api.transitionPrivacyRequest(
          detail.request.id,
          { action, scope, note },
          `privacy-${action}-${detail.request.id}-${Date.now()}`,
        );
        this.setData({ note: "", preview: null, confirmCode: "", confirmMatched: false });
        await this.refreshDetail();
        wx.showToast({ title: "状态已更新", icon: "success" });
      } catch (error) {
        wx.showToast({ title: error.message || "流转未完成，请稍后重试", icon: "none" });
      } finally {
        this.setData({ busy: "" });
      }
    },

    async loadPreview() {
      const detail = this.data.detail;
      if (!detail || this.data.busy) return;
      this.setData({ busy: "preview", resultText: "" });
      try {
        const preview = await api.previewPrivacyRequest(detail.request.id);
        const byScope = preview.affected_by_scope || preview.by_scope || {};
        const rows = Object.entries(byScope).map(
          ([key, count]) => `${SCOPE_LABELS[key] || key}：${Number(count || 0)} 条`,
        );
        this.setData({
          preview: {
            ...preview,
            rows,
            total_affected: Number(preview.total_affected || 0),
          },
          confirmCode: "",
          confirmMatched: false,
        });
      } catch (error) {
        this.setData({ resultText: error.message || "影响范围预览未能加载。" });
      } finally {
        this.setData({ busy: "" });
      }
    },

    async approve() {
      const { detail, preview } = this.data;
      if (!detail || !preview || this.data.busy) return;
      this.setData({ busy: "approve", resultText: "" });
      try {
        await api.approvePrivacyRequest(
          detail.request.id,
          { decision: "approved", expected_version: preview.request_version, note: this.data.note.trim() },
          `privacy-approve-${detail.request.id}-${Date.now()}`,
        );
        await this.refreshDetail();
        wx.showToast({ title: "已记录审批通过", icon: "success" });
      } catch (error) {
        wx.showToast({ title: error.message || "审批未完成", icon: "none" });
      } finally {
        this.setData({ busy: "" });
      }
    },

    async execute(event) {
      const dryRun = event.currentTarget.dataset.mode !== "execute";
      const { detail, preview } = this.data;
      if (!detail || !preview || this.data.busy) return;
      if (!dryRun) {
        if (!this.data.confirmMatched) {
          wx.showToast({ title: "请先输入申请单号或账号尾号核对", icon: "none" });
          return;
        }
        const confirmed = await new Promise((resolve) => {
          wx.showModal({
            title: "二次确认正式删除 / 脱敏",
            content: `申请单号后 6 位：${detail.requestShortId}\n账号尾号：${detail.accountShortId}\n影响记录：${preview.total_affected} 条\n\n正式执行后不可撤销，确定立即执行吗？`,
            confirmText: "确认执行",
            cancelText: "取消",
            success: (result) => resolve(Boolean(result.confirm)),
            fail: () => resolve(false),
          });
        });
        if (!confirmed) return;
      }
      this.setData({ busy: dryRun ? "dry_run" : "execute", resultText: "" });
      try {
        const result = await api.executePrivacyRequest(
          detail.request.id,
          { dry_run: dryRun, expected_version: preview.request_version },
          `privacy-${dryRun ? "dry-run" : "execute"}-${detail.request.id}-${Date.now()}`,
        );
        const status = result.execution && result.execution.status;
        this.setData({
          confirmCode: "",
          confirmMatched: false,
          resultText: `${dryRun ? "试运行" : "正式执行"}结果：${EXECUTION_STATUS_LABELS[status] || status || "已完成"}`,
        });
        await this.refreshDetail();
      } catch (error) {
        this.setData({ resultText: error.message || "本次执行未完成，请核对审批与开关状态。" });
      } finally {
        this.setData({ busy: "" });
      }
    },
  },
});
